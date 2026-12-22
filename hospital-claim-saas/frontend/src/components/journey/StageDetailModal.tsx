import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Eye, FileText, Mail, Upload, X } from "lucide-react";
import { Link } from "react-router-dom";
import { axiosClient } from "../../api/axiosClient";
import { stageFields, stageSettings } from "../../data/journeyStages";
import { maximumFileSize } from "../../data/documents";
import { acceptedFiles, formatList, needsFrame, previewBlob, supportedTypes, withType } from "../../lib/files";
import { isIdName } from "../../lib/ocr/patientDetails";
import { decisionOptions, type DetailField } from "../../data/stageFields";
import { compressImage } from "../../lib/ocr/imagePrep";
import { fileKindLabels, stageTitles, type ClaimPrefill, type FileKind, type JourneyDetail, type JourneyFile, type StageNumber, type SyncResult } from "../../types/journey";
import { documentLabels, fieldWarnings, missingFor } from "../../lib/fieldChecks";
import { stageSources } from "../../lib/ocr/stageMerge";
import { extractJourney, readDocument, type ExtractionReport } from "./autoExtract";
import { DocumentPreview } from "./LazyDocumentPreview";
import { journeyPreviewItems } from "./previewItems";
import { EmailThread } from "./EmailThread";
import { JourneyPath } from "./JourneyPath";
import { DocumentRequest, StageActions } from "./StageActions";
import { roleLabels } from "../../data/roles";
import { showSuccess } from "../../lib/toast";
import { confirmDialog } from "../../lib/confirm";
import { errorMessage, inputClass, pillClass, primaryClass, secondaryClass } from "./ui";

type Busy = "" | "uploading" | "reading" | "saving" | "working";

const progressLabels: Record<Exclude<Busy, "">, string> = {
  uploading: "Uploading document…",
  reading: "Reading document…",
  saving: "Saving…",
  working: "Working…",
};

function DetailInput({ field, value, auto, source, warning, disabled, onChange }: { field: DetailField; value: string; auto: boolean; source?: string; warning?: string; disabled: boolean; onChange: (value: string) => void }) {
  const shared = { value, disabled, className: `${inputClass} ${warning ? "!border-amber-400 !bg-amber-50 focus:!ring-amber-300/40" : ""}` };
  return (
    <div className={field.kind === "textarea" ? "sm:col-span-2" : ""}>
    <label className="block text-xs font-medium text-muted">
      <span className="mb-1 block">{field.label}</span>
      {field.kind === "decision" ? (
        <select {...shared} onChange={(event) => onChange(event.target.value)}>
          <option value="">Select status</option>
          {decisionOptions.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ) : field.kind === "textarea" ? (
        <textarea {...shared} rows={2} maxLength={1000} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input {...shared} type={field.kind === "date" ? "date" : "text"} inputMode={field.kind === "amount" ? "decimal" : undefined} maxLength={200} onChange={(event) => onChange(event.target.value)} />
      )}
    </label>
    {warning
      ? <p className="mt-0.5 text-[11px] font-medium text-amber-700">Verify extracted value — {warning}</p>
      : auto && <p className="mt-0.5 text-[11px] text-sky-700">{source ? `Filled from ${source}` : "Filled from the documents"} · check, then save</p>}
    </div>
  );
}

/** The likely type of a document, from its name. */
function kindFromName(fileName: string, stage: StageNumber): FileKind {
  const name = fileName.replace(/[_.-]+/g, " ");
  const rules: Array<[FileKind, boolean]> = [
    ["POLICY_CARD", /polic|insur|health ?card|e-?card|tpa/i.test(name)],
    ["GOV_ID", isIdName(fileName)],
    ["ITEMIZED_BILL", /bill|invoice|itemi[sz]ed|estimate/i.test(name)],
    ["CLINICAL_NOTES", /clinical|\bnotes?\b|discharge|summary|prescription|history/i.test(name)],
    ["DIAGNOSIS_REPORT", /diagnos|report|\blab\b|scan|x-?ray|mri|patholog|radiolog/i.test(name)],
  ];
  const { kinds } = stageSettings[stage];
  const matched = rules.find(([candidate, fits]) => fits && kinds.includes(candidate));
  return matched?.[0] ?? (stage === 3 ? "INSURER_LETTER" : "OTHER");
}

function nextKind(detail: JourneyDetail, stage: StageNumber): FileKind {
  const { required, kinds } = stageSettings[stage];
  return required.find((kind) => !detail.files.some((file) => file.stage === stage && file.kind === kind)) ?? kinds[0];
}

export function StageDetailModal({
  journeyId,
  initialStage,
  onStartClaim,
  onClose,
}: {
  journeyId: string;
  initialStage: StageNumber;
  onStartClaim?: (patientRecordId: string, prefill: ClaimPrefill) => void;
  onClose: () => void;
}) {
  const [stage, setStage] = useState<StageNumber>(initialStage);
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [edited, setEdited] = useState<Record<string, string> | null>(null);
  const [uploadKind, setUploadKind] = useState<FileKind | "">("");
  const [preview, setPreview] = useState<{ id: string; url: string; type: string } | null>(null);
  const [busy, setBusy] = useState<Busy>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fullPreview, setFullPreview] = useState(false);
  /** The reason being typed to reject or hold the journey; null while that panel is closed. */
  const [review, setReview] = useState<{ reason: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replacingRef = useRef<JourneyFile | null>(null);
  const base = `/journeys/${journeyId}`;

  const refresh = useCallback(async (): Promise<JourneyDetail> => {
    const { data } = await axiosClient.get<JourneyDetail>(base);
    setDetail(data);
    return data;
  }, [base]);

  /** Documents still being read in the background. */
  const [readingCount, setReadingCount] = useState(0);

  // Anything not yet read is read as soon as the journey is opened, and what it says is filled in.
  useEffect(() => {
    const onExtraction = (event: Event) => {
      const found = (event as CustomEvent<ExtractionReport>).detail;
      if (found.journeyId !== journeyId) return;
      setReadingCount(found.reading);
      if (found.reading) return;
      void refresh().catch(() => undefined);
      if (found.failed.length) setError(`Could not read ${found.failed.join(", ")}. Use Extract details to try again.`);
      if (found.returned?.length) setError(`An email was moved back to Overview for review. ${found.returned.join(" ")}`);
      if (found.filled) setNotice(`Filled ${found.filled} detail${found.filled === 1 ? "" : "s"} from the documents. Check them against the documents.`);
    };
    window.addEventListener("journey-extraction", onExtraction);
    void extractJourney(journeyId, { retry: true }).catch(() => undefined);
    return () => window.removeEventListener("journey-extraction", onExtraction);
  }, [journeyId, refresh]);

  useEffect(() => {
    refresh().catch((failure: unknown) => setError(errorMessage(failure, "Unable to load this journey.")));
    // New mail shows up without reopening the pop-up. Unsaved details are held separately and stay.
    const onMail = () => void refresh().catch(() => undefined);
    window.addEventListener("mail-updated", onMail);
    return () => window.removeEventListener("mail-updated", onMail);
  }, [refresh]);

  const files = detail?.files.filter((file) => file.stage === stage) ?? [];
  // The newest file is shown unless another has been picked.
  const current = files.find((file) => file._id === selectedId) ?? files[files.length - 1] ?? null;
  const previewable = current && current.stored && !current.hidden ? current : null;

  useEffect(() => {
    if (!previewable) return;
    let url = "";
    let cancelled = false;
    axiosClient.get<Blob>(`${base}/files/${previewable._id}?inline=true`, { responseType: "blob" })
      .then(async ({ data }) => {
        const view = await previewBlob(data, previewable.mimeType);
        if (cancelled) return;
        url = URL.createObjectURL(view);
        setPreview({ id: previewable._id, url, type: view.type });
      })
      .catch(() => !cancelled && setError("The document preview could not be loaded."));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [base, previewable?._id]);

  const saved = detail?.data.fields?.[stage] ?? {};
  const fields: Record<string, string> = { ...saved, ...edited };
  const dirty = edited !== null;
  const unconfirmed = (detail?.data.autoFields?.[stage] ?? []).filter((key) => edited?.[key] === undefined);
  const working = busy !== "";
  const canEdit = detail?.editableStages.includes(stage) === true;
  const previewUrl = preview && preview.id === current?._id ? preview.url : "";
  const isPdf = needsFrame(preview?.type ?? current?.mimeType ?? "");
  const kind = uploadKind || (detail ? nextKind(detail, stage) : stageSettings[stage].kinds[0]);

  // Stages 1 and 2 are saved to verify them, so they need their documents and details first.
  const reviewing = stage <= 2;
  const missing = detail && reviewing ? missingFor(stage, detail, fields) : { documents: [], fields: [] };
  const warnings = detail ? fieldWarnings(stage, fields, detail) : {};
  const sources = detail ? stageSources(detail)[stage] : {};
  const verifiedStage = detail ? (stage === 1 ? detail.stages[0].state === "VERIFIED" : stage === 2 ? detail.stages[1].state === "COMPLETE" : false) : false;
  const stopped = Boolean(detail?.onHold || detail?.closed);
  const nothingToSave = !dirty && unconfirmed.length === 0;
  // Stage 2 waits for stage 1 to be verified.
  const waitsForStageOne = stage === 2 && Boolean(detail) && detail!.stages[0].state !== "VERIFIED" && !detail!.closed;
  const incomplete = waitsForStageOne || missing.documents.length > 0 || missing.fields.length > 0;
  const saveBlocked = stopped || (reviewing ? incomplete || (verifiedStage && nothingToSave) : nothingToSave);
  const saveNote = !reviewing || !detail ? ""
    : waitsForStageOne ? "Complete & verify Stage 1 (Patient Documentation) first."
    : missing.documents.length ? `Missing required document: ${missing.documents.join(", ")}`
      : missing.fields.length ? `Missing required details: ${missing.fields.join(", ")}`
        : detail.onHold ? "On hold. Resume the journey to save."
          : verifiedStage && nothingToSave ? "Verified. Nothing to save." : "";
  /** Rejecting or holding is possible until the claim goes to the insurer, by those who can act on the step. */
  const canReview = reviewing && Boolean(detail) && detail!.insurerState === "NOT_SUBMITTED" && !detail!.closed && detail!.currentStage <= 2 && detail!.editableStages.includes(detail!.currentStage);
  const labels = documentLabels(files);

  const confirmDiscard = useCallback(async () => !dirty || confirmDialog({ title: "Discard the unsaved details on this stage?", message: "The details you typed have not been saved.", confirmLabel: "Discard", cancelLabel: "Keep Editing", tone: "danger" }), [dirty]);

  const close = useCallback(async () => {
    if (busy === "uploading" || busy === "saving" || busy === "working") return;
    if (await confirmDiscard()) onClose();
  }, [busy, confirmDiscard, onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (fullPreview) setFullPreview(false);
      else void close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, fullPreview]);

  async function chooseStage(next: StageNumber): Promise<void> {
    if (next === stage || working || !await confirmDiscard()) return;
    setStage(next);
    setReview(null);
    setSelectedId("");
    setEdited(null);
    setUploadKind("");
    setError("");
    setNotice("");
  }

  /** Runs a request that returns the updated journey. */
  async function change(request: () => Promise<{ data: JourneyDetail }>, success: string, fallback: string, state: Busy = "working"): Promise<boolean> {
    setError("");
    setNotice("");
    setBusy(state);
    try {
      const { data } = await request();
      const queued = (data as JourneyDetail & { queuedRequest?: { sent: boolean; to: string; message?: string } }).queuedRequest;
      setDetail(data);
      setNotice(queued
        ? `${success} ${queued.sent ? `The document request was sent to ${queued.to}.` : `The document request to ${queued.to} was not sent: ${queued.message ?? "unknown error"} Send it from stage 2.`}`
        : success);
      showSuccess(success);
      window.dispatchEvent(new CustomEvent("claims-updated"));
      return true;
    } catch (failure) {
      setError(errorMessage(failure, fallback));
      return false;
    } finally {
      setBusy("");
    }
  }

  const runAction = (action: string, body: object, success: string) =>
    change(() => axiosClient.post<JourneyDetail>(`${base}/actions/${action}`, body), success, "That step could not be completed.");

  async function fetchPersonalMail(): Promise<void> {
    setError("");
    setNotice("");
    setBusy("working");
    try {
      const { data } = await axiosClient.post<SyncResult>(`${base}/fetch-personal-mail`);
      await refresh();
      setNotice(data.matched
        ? `Fetched ${data.matched} email${data.matched === 1 ? "" : "s"}. Check and verify the documents.${data.remaining ? " Fetch again for more." : ""}`
        : "No new emails with attachments were found from this address.");
      window.dispatchEvent(new CustomEvent("claims-updated"));
    } catch (failure) {
      setError(errorMessage(failure, "The mailbox could not be searched."));
    } finally {
      setBusy("");
    }
  }

  /** Reads a document, then fills the stages from all of them. Says so when it found nothing new. */
  async function extract(file: JourneyFile, content?: Blob): Promise<void> {
    setBusy("reading");
    try {
      await readDocument(journeyId, file, content);
      const result = await extractJourney(journeyId, { first: file._id });
      await refresh();
      if (!result.filled) setNotice("No new details were found. Anything you entered yourself is left as it is.");
    } catch {
      setNotice("The document was kept, but automatic reading failed. Use Extract details to try again, or enter the details.");
    }
  }

  async function upload(selection: File[]): Promise<void> {
    const chosen = selection.map(withType);
    const replacing = replacingRef.current;
    replacingRef.current = null;
    setError("");
    setNotice("");
    if (chosen.some((item) => !supportedTypes.includes(item.type))) return setError(`Upload ${formatList} files.`);
    if (chosen.some((item) => !item.type.startsWith("image/") && item.size > maximumFileSize)) return setError("PDF and Word files must be 4 MB or smaller.");
    setBusy("uploading");
    try {
      const added: Array<{ file: JourneyFile; original: File }> = [];
      for (const selected of replacing ? chosen.slice(0, 1) : chosen) {
        const file = selected.type.startsWith("image/") ? await compressImage(selected, maximumFileSize) : selected;
        const form = new FormData();
        form.append("stage", String(stage));
        // Several files at once are sorted by their names; one on its own takes the chosen type.
        form.append("kind", replacing?.kind ?? (chosen.length > 1 ? kindFromName(selected.name, stage) : kind));
        if (replacing) form.append("replaces", replacing._id);
        form.append("file", file);
        const { data } = await axiosClient.post<JourneyFile>(`${base}/files`, form, { headers: { "Content-Type": "multipart/form-data" } });
        added.push({ file: data, original: selected });
      }
      // Started before anything is announced, so that the originals are read: they are sharper than the stored copies.
      const readings = added.map(({ file, original }) => readDocument(journeyId, file, original).catch(() => undefined));
      await refresh();
      setSelectedId(added[added.length - 1].file._id);
      setUploadKind("");
      window.dispatchEvent(new CustomEvent("claims-updated"));
      setBusy("reading");
      await Promise.all(readings);
      const result = await extractJourney(journeyId, { retry: true });
      await refresh();
      // Another reading may have filled the details first, and then its message stays.
      if (!result.filled && !result.failed.length) setNotice((current) => current || "Saved. No new details were read from the upload.");
    } catch (failure) {
      setError(errorMessage(failure, "Upload failed. Check the files and try again."));
      await refresh().catch(() => undefined);
    } finally {
      setBusy("");
    }
  }

  async function extractExisting(): Promise<void> {
    if (!previewable) return;
    setError("");
    setNotice("");
    try {
      await extract(previewable);
    } finally {
      setBusy("");
    }
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy("saving");
    try {
      const { data } = await axiosClient.put<JourneyDetail & { queuedRequest?: { sent: boolean; to: string; message?: string } }>(`${base}/stages/${stage}/fields`, { fields, edited: Object.keys(edited ?? {}) });
      const queued = data.queuedRequest
        ? data.queuedRequest.sent ? ` The document request was sent to ${data.queuedRequest.to}.` : ` The document request to ${data.queuedRequest.to} was not sent: ${data.queuedRequest.message ?? "unknown error"} Send it below.`
        : "";
      setDetail(data);
      setEdited(null);
      window.dispatchEvent(new CustomEvent("claims-updated"));
      if (stage === 1 && data.stages[0].state === "VERIFIED") {
        // On to the hospital's documents, without having to open the next stage.
        setStage(2);
        setSelectedId("");
        setUploadKind("");
        setNotice(`Stage 1 saved and its documents verified. This is stage 2: the hospital's documents.${queued}`);
      } else if (stage === 2 && data.stages[1].state === "COMPLETE") {
        setNotice(data.stages[0].state === "VERIFIED"
          ? "Stage 2 saved and its documents verified. Stages 1 and 2 are done."
          : "Stage 2 saved and its documents verified. Save stage 1 as well to confirm the claim.");
      } else {
        setNotice("Saved. This stage has been updated.");
      }
    } catch (failure) {
      setError(errorMessage(failure, "The details could not be saved."));
    } finally {
      setBusy("");
    }
  }

  /** Puts the journey on hold, or closes it, with the reviewer's reason. */
  async function stop(action: "holdJourney" | "rejectJourney"): Promise<void> {
    if (!review) return;
    if (action === "rejectJourney" && !await confirmDialog({ title: "Reject this journey?", message: "It is closed for good and nobody is emailed.", confirmLabel: "Reject Journey", tone: "danger" })) return;
    if (await runAction(action, { reason: review.reason.trim() }, action === "holdJourney" ? "The journey is on hold." : "The journey was rejected at review.")) setReview(null);
  }

  async function remove(): Promise<void> {
    if (!current) return;
    // Removed at once: a stored copy is kept in the records, so nothing is lost.
    if (await change(() => axiosClient.delete<JourneyDetail>(`${base}/files/${current._id}`), `Removed "${current.originalName}" from this stage. A stored copy is kept in the records.`, "The document could not be removed.")) {
      setSelectedId("");
    }
  }

  function chooseFile(replacing: JourneyFile | null): void {
    if (!fileInputRef.current) return;
    replacingRef.current = replacing;
    fileInputRef.current.value = "";
    fileInputRef.current.click();
  }

  function handleFile(event: ChangeEvent<HTMLInputElement>): void {
    const chosen = [...event.target.files ?? []];
    if (chosen.length) void upload(chosen);
  }

  function handleDrop(event: DragEvent): void {
    event.preventDefault();
    const dropped = [...event.dataTransfer.files ?? []];
    replacingRef.current = null;
    if (dropped.length && canEdit && !working) void upload(dropped);
  }

  const view = detail?.stages[stage - 1];
  /** Who the journey is waiting for, at the step it is on. */
  const pendingAt = !detail ? ""
    : detail.closed ? ""
      : detail.onHold ? "On hold"
        : detail.waitingOn ? (detail.waitingOn === "INSURER" ? "Insurer" : "Hospital")
          : detail.pendingDepartment ? roleLabels[detail.pendingDepartment] : "";
  /** Stage 3's details record the insurer's reply, so there are none to give until the claim has been submitted. */
  const awaitingSubmission = stage === 3 && detail?.insurerState === "NOT_SUBMITTED";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-backdrop/75 p-4 backdrop-blur-[2px]" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section role="dialog" aria-modal="true" aria-labelledby="stage-detail-title" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} className="my-auto w-full max-w-5xl rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="border-b border-line px-6 pb-3 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="stage-detail-title" className="text-lg font-semibold text-ink">Stage {stage} · {stageTitles[stage]}</h2>
              {detail && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="font-medium text-ink">{detail.patientName} · {detail.claimNumber}{detail.uhid ? ` · UHID ${detail.uhid}` : ""}</span>
                  <span className="rounded-full bg-surface-3 px-2 py-0.5 font-medium text-muted">{view?.label}</span>
                  {pendingAt
                    ? <span className="rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 font-semibold text-gold">Task pending at: {pendingAt}{detail.currentStage !== stage ? ` (stage ${detail.currentStage})` : ""}</span>
                    : detail.closed && <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800">Completed</span>}
                  <span>Email reference {detail.tag}</span>
                </p>
              )}
            </div>
            <button type="button" aria-label="Close" autoFocus onClick={() => void close()} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-dim hover:bg-surface-3 hover:text-muted"><X size={18} /></button>
          </div>
          {detail && <JourneyPath stages={detail.stages} currentStage={stage} closed={false} onSelect={(next) => void chooseStage(next)} />}
        </div>
        <input ref={fileInputRef} type="file" multiple accept={acceptedFiles} onChange={handleFile} className="sr-only" tabIndex={-1} aria-hidden="true" />

        {!detail ? (
          <p className={`p-8 text-center text-sm ${error ? "text-rose-700" : "text-muted"}`}>{error || "Loading stage…"}</p>
        ) : (
          <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
            <div className="space-y-3 md:col-span-5">
              {files.length > 1 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Documents on this stage">
                  {files.map((file) => (
                    <li key={file._id}>
                      <button type="button" onClick={() => setSelectedId(file._id)} aria-pressed={file._id === current?._id} className={`${pillClass} ${file._id === current?._id ? "!border-line-strong !bg-surface-3 !text-ink" : ""}`}>
                        {file.verified && <CheckCircle2 size={12} className="text-emerald-700" />}{labels.get(file._id)}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {current && (
                <div className="rounded-xl border border-line bg-surface-2/80 p-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-800">
                    {current.source === "EMAIL" ? <><Mail size={12} /> Received via Gmail</> : <><Upload size={12} /> Uploaded by Operator</>}
                  </span>
                  <div className="mt-3 rounded-lg border border-line bg-surface p-2 shadow-sm">
                    {!previewable ? (
                      <p className="flex h-32 items-center justify-center px-3 text-center text-xs text-muted">{current.hidden ? (current.source === "EMAIL" ? "Your account cannot open this email document." : "Your account cannot open documents stored in Google Drive.") : "No copy is stored. Open it in Gmail, or upload it with Replace."}</p>
                    ) : !previewUrl ? (
                      <p className="flex h-48 items-center justify-center text-xs text-muted">Loading preview…</p>
                    ) : isPdf ? (
                      <iframe src={previewUrl} title={current.originalName} className="h-64 w-full rounded-md" />
                    ) : (
                      <img src={previewUrl} alt={current.originalName} className="max-h-64 w-full rounded-md object-contain" />
                    )}
                  </div>
                  <p className="mt-2 flex items-center gap-1.5 break-all text-xs text-muted"><FileText size={13} className="shrink-0" /> {current.originalName}{current.verified && <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">Verified</span>}</p>
                  <p className="mt-0.5 text-[11px] text-muted-dim">{fileKindLabels[current.kind]} · {current.uploadedBy ? `${current.uploadedBy} · ` : ""}{new Date(current.uploadedAt).toLocaleString()}</p>
                  {current.storage === "DRIVE" && (
                    <p className="mt-1 text-[11px] text-muted">
                      Stored in Google Drive
                      {current.driveLink && <> · <a href={current.driveLink} target="_blank" rel="noreferrer" className="font-medium text-ink underline">Open in Drive</a></>}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={!previewUrl} onClick={() => setFullPreview(true)} className={pillClass}><Eye size={14} /> Preview Full Document</button>
                    {canEdit && !current.hidden && (
                      <>
                        {/* Stages 1 and 2 are verified by saving them. */}
                        {stage > 2 && (
                        <button type="button" disabled={working || !current.stored} onClick={() => void change(() => axiosClient.patch<JourneyDetail>(`${base}/files/${current._id}`, { verified: !current.verified }), current.verified ? "Verification removed." : "Document verified.", "The document could not be updated.")} className={`${pillClass} ${current.verified ? "!border-emerald-300 !bg-emerald-50 !text-emerald-800" : "!border-line-strong !text-ink"}`}>
                          <CheckCircle2 size={14} /> {current.verified ? "Verified (undo)" : "Mark Verified"}
                        </button>
                        )}
                        <button type="button" disabled={working} onClick={() => chooseFile(current)} className={pillClass}>Replace</button>
                        <button type="button" disabled={working} onClick={() => void remove()} className={`${pillClass} !border-rose-300 !text-rose-700 hover:!bg-rose-50`}>Remove</button>
                        <button type="button" disabled={working || !previewable} onClick={() => void extractExisting()} className={pillClass}>Extract details</button>
                      </>
                    )}
                  </div>
                  {canEdit && !current.hidden && (
                    <label className="mt-3 block text-xs font-medium text-muted">
                      <span className="mb-1 block">This document is a</span>
                      <select value={current.kind} disabled={working} onChange={(event) => void change(() => axiosClient.patch<JourneyDetail>(`${base}/files/${current._id}`, { kind: event.target.value }), "Document type updated.", "The document type could not be changed.")} className={inputClass}>
                        {stageSettings[stage].kinds.map((option) => <option key={option} value={option}>{fileKindLabels[option]}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              )}
              {canEdit ? (
                <div className="rounded-xl border-2 border-dashed border-line-strong bg-surface-2/80 p-4 text-center">
                  <p className="text-xs font-semibold text-ink">{current ? "Add another document" : "No email or document received for this stage yet"}</p>
                  <p className="mt-1 text-[11px] text-muted">Drop files here or browse: {formatList}. Photos over 4 MB are compressed. Details are read automatically.</p>
                  <select aria-label="Document type to upload" value={kind} disabled={working} onChange={(event) => setUploadKind(event.target.value as FileKind)} className={`${inputClass} mt-3`}>
                    {stageSettings[stage].kinds.map((option) => <option key={option} value={option}>{fileKindLabels[option]}</option>)}
                  </select>
                  <DocumentRequest detail={detail} stage={stage} disabled={working} run={runAction}>
                    <button type="button" disabled={working} onClick={() => chooseFile(null)} className={secondaryClass}><Upload size={13} /> Manual Upload</button>
                  </DocumentRequest>
                  <p className="mt-2 text-[11px] text-muted-dim">Manual Upload is the backup for documents received outside email: portal, WhatsApp or hard copy.</p>
                </div>
              ) : !current ? (
                <p className="rounded-xl bg-surface-2 p-4 text-center text-xs text-muted">No documents on this stage. Your role can view it but cannot upload to it.</p>
              ) : null}
            </div>

            <div className="space-y-3 md:col-span-7">
              {working && <p role="status" className="inline-flex items-center gap-2 rounded-full bg-surface-3 px-3 py-1.5 text-xs font-medium text-ink"><span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-transparent" />{progressLabels[busy as Exclude<Busy, "">]}</p>}
              {!working && readingCount > 0 && <p role="status" className="inline-flex items-center gap-2 rounded-full bg-surface-3 px-3 py-1.5 text-xs font-medium text-ink"><span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-transparent" />Reading {readingCount} document{readingCount === 1 ? "" : "s"}…</p>}
              {!working && notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
              {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
              {!canEdit && <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-muted">View only for your role.</p>}

              {detail.onHold && detail.data.hold && (
                <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-3 p-3 text-xs text-ink">
                  <span><span className="font-semibold">On hold:</span> {detail.data.hold.reason} <span className="text-muted">· {detail.data.hold.by}, {new Date(detail.data.hold.at).toLocaleString()}</span></span>
                  {detail.editableStages.includes(detail.data.hold.stage ?? detail.currentStage) && <button type="button" disabled={working} onClick={() => void runAction("resumeJourney", {}, "The journey was resumed.")} className={secondaryClass}>Resume</button>}
                </div>
              )}
              {detail.data.rejection && (
                <div role="status" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                  <span className="font-semibold">Rejected at review:</span> {detail.data.rejection.reason} <span className="text-rose-700">· {detail.data.rejection.by}, {new Date(detail.data.rejection.at).toLocaleString()}</span>
                </div>
              )}
              <StageActions
                key={`${stage}-${detail.data.insurer?.state ?? ""}`}
                stage={stage}
                detail={detail}
                current={fields}
                disabled={working}
                canEdit={canEdit}
                run={runAction}
                fetchPersonalMail={() => void fetchPersonalMail()}
                onAttach={() => { setUploadKind("OTHER"); chooseFile(null); }}
                onCreateClaim={async (prefill) => {
                  const patientRecordId = detail.patientRecordId;
                  if (!patientRecordId || !await confirmDiscard()) return;
                  onClose();
                  onStartClaim?.(patientRecordId, prefill);
                }}
              />

              {!awaitingSubmission && <form onSubmit={(event) => void save(event)} className="space-y-2.5 rounded-lg border border-line p-3">
                <h4 className="text-xs font-semibold text-ink">Stage details</h4>
                {stage > 2 && <p className="text-[11px] text-muted">Reference details read from the documents. Saving them does not change the claim status; use the action above for that.</p>}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {stageFields(stage).map((field) => (
                    <DetailInput key={field.key} field={field} value={fields[field.key] ?? ""} auto={unconfirmed.includes(field.key)} source={sources[field.key] && saved[field.key] === fields[field.key] ? sources[field.key] : undefined} warning={warnings[field.key]} disabled={!canEdit || working} onChange={(value) => { setEdited((previous) => ({ ...previous, [field.key]: value })); setNotice(""); }} />
                  ))}
                </div>
                {current && (
                  <details className="rounded-lg border border-line px-3 py-2">
                    <summary className="cursor-pointer text-xs font-medium text-muted">View Raw Extracted Text</summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] text-muted">{current.rawText || "No text has been extracted from this file yet."}</pre>
                  </details>
                )}
                {canEdit && (
                  <div className="space-y-2">
                    {review && (
                      <div className="rounded-lg border border-line bg-surface-2 p-3">
                        <label className="block text-xs font-medium text-muted">
                          <span className="mb-1 block">Reason</span>
                          <textarea aria-label="Reason for rejecting or holding" rows={2} maxLength={500} value={review.reason} onChange={(event) => setReview({ reason: event.target.value })} placeholder="What is wrong, or what is being waited for?" className={inputClass} />
                        </label>
                        <div className="mt-2 flex flex-wrap justify-end gap-2">
                          <button type="button" disabled={working} onClick={() => setReview(null)} className={secondaryClass}>Cancel</button>
                          <button type="button" disabled={working || review.reason.trim().length < 3} onClick={() => void stop("holdJourney")} className={secondaryClass}>Put on Hold</button>
                          <button type="button" disabled={working || review.reason.trim().length < 3} onClick={() => void stop("rejectJourney")} className="inline-flex items-center gap-1.5 rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-ink hover:bg-rose-800 disabled:opacity-50">Reject Journey</button>
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {saveNote && <p role={incomplete ? "alert" : "status"} className={`mr-auto text-xs ${incomplete ? "font-medium text-amber-800" : "text-muted"}`}>{saveNote}</p>}
                      {canReview && !review && <button type="button" disabled={working} onClick={() => setReview({ reason: "" })} className={secondaryClass}>Reject / Hold</button>}
                      {dirty && <button type="button" disabled={working} onClick={() => setEdited(null)} className={secondaryClass}>Discard</button>}
                      <button type="submit" disabled={working || saveBlocked} className={primaryClass}>Save & Update Stage</button>
                    </div>
                  </div>
                )}
              </form>}

              <EmailThread key={stage} emails={detail.emails} stage={stage} hiddenCount={detail.hiddenEmails} />
              {detail.claimId && <p className="text-right text-xs"><Link to={`/claims/${detail.claimId}`} onClick={onClose} className="font-medium text-ink underline">Open claim page</Link></p>}
            </div>
          </div>
        )}
      </section>
      {fullPreview && current && <DocumentPreview items={journeyPreviewItems(journeyId, files)} startKey={current._id} onClose={() => setFullPreview(false)} />}
    </div>,
    document.body,
  );
}
