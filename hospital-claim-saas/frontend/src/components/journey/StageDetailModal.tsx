import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Eye, FileText, Mail, Upload, X } from "lucide-react";
import { Link } from "react-router-dom";
import { axiosClient } from "../../api/axiosClient";
import { stageFields, stageSettings } from "../../data/journeyStages";
import { allowedMimeTypes, maximumFileSize } from "../../data/documents";
import { decisionOptions, type DetailField } from "../../data/stageFields";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { compressImage } from "../../lib/ocr/imagePrep";
import { extractStageFields } from "../../lib/ocr/stageExtractors";
import { fileKindLabels, stageTitles, type ClaimPrefill, type FileKind, type JourneyDetail, type JourneyFile, type StageNumber, type SyncResult } from "../../types/journey";
import { EmailThread } from "./EmailThread";
import { JourneyPath } from "./JourneyPath";
import { StageActions } from "./StageActions";
import { errorMessage, inputClass, pillClass, primaryClass, secondaryClass } from "./ui";

const uploadTypes = allowedMimeTypes.filter((type) => type !== "image/gif");

type Busy = "" | "uploading" | "reading" | "saving" | "working";

const progressLabels: Record<Exclude<Busy, "">, string> = {
  uploading: "Uploading document…",
  reading: "Reading document…",
  saving: "Saving…",
  working: "Working…",
};

function DetailInput({ field, value, disabled, onChange }: { field: DetailField; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const shared = { value, disabled, className: inputClass };
  return (
    <label className={`block text-xs font-medium text-slate-700 ${field.kind === "textarea" ? "sm:col-span-2" : ""}`}>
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
  );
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
  const [preview, setPreview] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState<Busy>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fullPreview, setFullPreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replacingRef = useRef<JourneyFile | null>(null);
  const base = `/journeys/${journeyId}`;

  const refresh = useCallback(async (): Promise<JourneyDetail> => {
    const { data } = await axiosClient.get<JourneyDetail>(base);
    setDetail(data);
    return data;
  }, [base]);

  const stageRef = useRef(stage);
  stageRef.current = stage;
  const editedRef = useRef(edited);
  editedRef.current = edited;
  const autoFilled = useRef(false);

  /**
   * Reads the stage 1 documents once when the pop-up opens and fills the details that are still empty.
   * Saved values and anything typed are never replaced; the operator checks the result and saves.
   */
  const autoFillStageOne = useCallback(async (loaded: JourneyDetail): Promise<void> => {
    const { group, fieldKeys } = stageSettings[1];
    const documents = loaded.files
      .filter((file) => file.stage === 1 && file.stored && !file.hidden)
      // Policy details are taken from the policy card first.
      .sort((a, b) => Number(b.kind === "POLICY_CARD") - Number(a.kind === "POLICY_CARD"));
    const found: Record<string, string> = {};
    let latest = loaded;
    for (const file of documents) {
      let fieldsFound: Record<string, string>;
      if (file.rawText) {
        fieldsFound = extractStageFields(group, file.rawText);
      } else {
        try {
          const { data } = await axiosClient.get<Blob>(`${base}/files/${file._id}`, { responseType: "blob" });
          const result = await extractFromDocument(data.type === file.mimeType ? data : new Blob([data], { type: file.mimeType }), group);
          fieldsFound = result.fields;
          const kept = Object.fromEntries(Object.entries(result.fields).filter(([key, value]) => value && fieldKeys.includes(key)));
          // Kept with the file, so the document is not read again next time.
          latest = (await axiosClient.patch<JourneyDetail>(`${base}/files/${file._id}`, { fields: kept, rawText: result.rawText.slice(0, 30000) })).data;
        } catch {
          continue;
        }
      }
      for (const [key, value] of Object.entries(fieldsFound)) if (value && fieldKeys.includes(key) && !found[key]) found[key] = value;
    }
    if (!found.patientName && latest.patientName && latest.patientName !== "Unknown patient") found.patientName = latest.patientName;
    if (latest !== loaded) setDetail(latest);
    if (stageRef.current !== 1) return;
    const saved = latest.data.fields?.["1"] ?? {};
    const start = editedRef.current ?? saved;
    const additions = Object.fromEntries(Object.entries(found).filter(([key]) => !start[key]));
    const filled = Object.keys(additions).length;
    // Applied to the latest typing, which may have changed while the documents were read.
    if (filled) {
      setEdited((previous) => {
        const current = previous ?? saved;
        return { ...current, ...Object.fromEntries(Object.entries(additions).filter(([key]) => !current[key])) };
      });
    }
    if (filled) setNotice(`Filled ${filled} detail${filled === 1 ? "" : "s"} from the documents and the patient's profile. Check them, then save.`);
  }, [base]);

  useEffect(() => {
    if (!detail || stage !== 1 || autoFilled.current || !detail.editableStages.includes(1)) return;
    autoFilled.current = true;
    void autoFillStageOne(detail).catch(() => undefined);
  }, [autoFillStageOne, detail, stage]);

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
      .then(({ data }) => {
        if (cancelled) return;
        url = URL.createObjectURL(data);
        setPreview({ id: previewable._id, url });
      })
      .catch(() => !cancelled && setError("The document preview could not be loaded."));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setPreview(null);
    };
  }, [base, previewable?._id]);

  const saved = detail?.data.fields?.[stage] ?? {};
  const fields = edited ?? saved;
  const dirty = edited !== null;
  const working = busy !== "";
  const canEdit = detail?.editableStages.includes(stage) === true;
  const previewUrl = preview && preview.id === current?._id ? preview.url : "";
  const isPdf = current?.mimeType === "application/pdf";
  const kind = uploadKind || (detail ? nextKind(detail, stage) : stageSettings[stage].kinds[0]);

  const confirmDiscard = useCallback(() => !dirty || window.confirm("Discard the unsaved details on this stage?"), [dirty]);

  const close = useCallback(() => {
    if (busy === "uploading" || busy === "saving" || busy === "working") return;
    if (confirmDiscard()) onClose();
  }, [busy, confirmDiscard, onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (fullPreview) setFullPreview(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, fullPreview]);

  function chooseStage(next: StageNumber): void {
    if (next === stage || working || !confirmDiscard()) return;
    setStage(next);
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
      setDetail(data);
      setNotice(success);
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

  /** Reads a document in the browser, keeps its text with the file and suggests the stage details. */
  async function readDocument(file: JourneyFile, content: Blob, replaceExisting: boolean, base_: Record<string, string>): Promise<void> {
    setBusy("reading");
    try {
      const { group, fieldKeys } = stageSettings[stage];
      const result = await extractFromDocument(content, group);
      const found = Object.fromEntries(Object.entries(result.fields).filter(([key, value]) => value && fieldKeys.includes(key)));
      const { data } = await axiosClient.patch<JourneyDetail>(`${base}/files/${file._id}`, { fields: found, rawText: result.rawText.slice(0, 30000) });
      setDetail(data);
      const filled = Object.fromEntries(Object.entries(found).filter(([key]) => replaceExisting || !base_[key]));
      if (Object.keys(filled).length > 0) {
        setEdited({ ...base_, ...filled });
        setNotice(`Extracted ${Object.keys(filled).length} detail${Object.keys(filled).length === 1 ? "" : "s"}. Check them against the document, then save.`);
      } else {
        setNotice("No new details could be read automatically. Enter them from the document, then save.");
      }
    } catch {
      setNotice("The document was kept, but automatic reading failed. Enter the details manually, then save.");
    }
  }

  async function upload(selected: File): Promise<void> {
    const replacing = replacingRef.current;
    replacingRef.current = null;
    setError("");
    setNotice("");
    if (!uploadTypes.includes(selected.type)) return setError("Upload a JPG, PNG, WEBP or PDF file.");
    if (selected.type === "application/pdf" && selected.size > maximumFileSize) return setError("PDF files must be 4 MB or smaller.");
    setBusy("uploading");
    try {
      const file = selected.type.startsWith("image/") ? await compressImage(selected, maximumFileSize) : selected;
      const form = new FormData();
      form.append("stage", String(stage));
      form.append("kind", replacing?.kind ?? kind);
      if (replacing) form.append("replaces", replacing._id);
      form.append("file", file);
      const { data } = await axiosClient.post<JourneyFile>(`${base}/files`, form, { headers: { "Content-Type": "multipart/form-data" } });
      await refresh();
      setSelectedId(data._id);
      setUploadKind("");
      window.dispatchEvent(new CustomEvent("claims-updated"));
      // The original is read, since it is sharper than a compressed copy.
      await readDocument(data, selected, false, fields);
    } catch (failure) {
      setError(errorMessage(failure, "Upload failed. Check the file and try again."));
    } finally {
      setBusy("");
    }
  }

  async function extractExisting(): Promise<void> {
    if (!previewable) return;
    setError("");
    setNotice("");
    setBusy("reading");
    try {
      const { data } = await axiosClient.get<Blob>(`${base}/files/${previewable._id}`, { responseType: "blob" });
      await readDocument(previewable, data.type === previewable.mimeType ? data : new Blob([data], { type: previewable.mimeType }), true, fields);
    } catch (failure) {
      setError(errorMessage(failure, "The document could not be opened."));
    } finally {
      setBusy("");
    }
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (await change(() => axiosClient.put<JourneyDetail>(`${base}/stages/${stage}/fields`, { fields }), "Saved. This stage has been updated.", "The details could not be saved.", "saving")) {
      setEdited(null);
    }
  }

  async function remove(): Promise<void> {
    if (!current || !window.confirm(`Remove "${current.originalName}" from this stage? A stored copy is kept in the records.`)) return;
    if (await change(() => axiosClient.delete<JourneyDetail>(`${base}/files/${current._id}`), "Removed from this stage.", "The document could not be removed.")) {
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
    const file = event.target.files?.[0];
    if (file) void upload(file);
  }

  function handleDrop(event: DragEvent): void {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    replacingRef.current = null;
    if (file && canEdit && !working) void upload(file);
  }

  const view = detail?.stages[stage - 1];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[2px]" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section role="dialog" aria-modal="true" aria-labelledby="stage-detail-title" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} className="my-auto w-full max-w-5xl rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        <div className="border-b border-slate-100 px-6 pb-3 pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="stage-detail-title" className="text-lg font-semibold text-slate-900">Stage {stage} · {stageTitles[stage]}</h2>
              {detail && (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{detail.patientName} · {detail.claimNumber}</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">{view?.label}</span>
                  <span>Email reference {detail.tag}</span>
                </p>
              )}
            </div>
            <button type="button" aria-label="Close" autoFocus onClick={close} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={18} /></button>
          </div>
          {detail && <JourneyPath stages={detail.stages} currentStage={stage} closed={false} onSelect={chooseStage} />}
        </div>
        <input ref={fileInputRef} type="file" accept={uploadTypes.join(",")} onChange={handleFile} className="sr-only" tabIndex={-1} aria-hidden="true" />

        {!detail ? (
          <p className={`p-8 text-center text-sm ${error ? "text-rose-700" : "text-slate-500"}`}>{error || "Loading stage…"}</p>
        ) : (
          <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
            <div className="space-y-3 md:col-span-5">
              {files.length > 1 && (
                <ul className="flex flex-wrap gap-1.5" aria-label="Documents on this stage">
                  {files.map((file) => (
                    <li key={file._id}>
                      <button type="button" onClick={() => setSelectedId(file._id)} aria-pressed={file._id === current?._id} className={`${pillClass} ${file._id === current?._id ? "!border-teal-700 !bg-teal-50 !text-teal-800" : ""}`}>
                        {file.verified && <CheckCircle2 size={12} className="text-emerald-700" />}{fileKindLabels[file.kind]}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {current && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-4">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-800">
                    {current.source === "EMAIL" ? <><Mail size={12} /> Received via Gmail</> : <><Upload size={12} /> Uploaded by Operator</>}
                  </span>
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
                    {!previewable ? (
                      <p className="flex h-32 items-center justify-center px-3 text-center text-xs text-slate-500">{current.hidden ? (current.source === "EMAIL" ? "Your account cannot open this email document." : "Your account cannot open documents stored in Google Drive.") : "No copy is stored. Open it in Gmail, or upload it with Replace."}</p>
                    ) : !previewUrl ? (
                      <p className="flex h-48 items-center justify-center text-xs text-slate-500">Loading preview…</p>
                    ) : isPdf ? (
                      <iframe src={previewUrl} title={current.originalName} className="h-64 w-full rounded-md" />
                    ) : (
                      <img src={previewUrl} alt={current.originalName} className="max-h-64 w-full rounded-md object-contain" />
                    )}
                  </div>
                  <p className="mt-2 flex items-center gap-1.5 break-all text-xs text-slate-600"><FileText size={13} className="shrink-0" /> {current.originalName}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">{fileKindLabels[current.kind]} · {current.uploadedBy ? `${current.uploadedBy} · ` : ""}{new Date(current.uploadedAt).toLocaleString()}</p>
                  {current.storage === "DRIVE" && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Stored in Google Drive
                      {current.driveLink && <> · <a href={current.driveLink} target="_blank" rel="noreferrer" className="font-medium text-teal-800 underline">Open in Drive</a></>}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={!previewUrl} onClick={() => setFullPreview(true)} className={pillClass}><Eye size={14} /> Preview Full Document</button>
                    {canEdit && !current.hidden && (
                      <>
                        <button type="button" disabled={working || !current.stored} onClick={() => void change(() => axiosClient.patch<JourneyDetail>(`${base}/files/${current._id}`, { verified: !current.verified }), current.verified ? "Verification removed." : "Document verified.", "The document could not be updated.")} className={`${pillClass} ${current.verified ? "!border-emerald-300 !bg-emerald-50 !text-emerald-800" : "!border-teal-600 !text-teal-800"}`}>
                          <CheckCircle2 size={14} /> {current.verified ? "Verified (undo)" : "Mark Verified"}
                        </button>
                        <button type="button" disabled={working} onClick={() => chooseFile(current)} className={pillClass}>Replace</button>
                        <button type="button" disabled={working} onClick={() => void remove()} className={`${pillClass} !border-rose-300 !text-rose-700 hover:!bg-rose-50`}>Remove</button>
                        <button type="button" disabled={working || !previewable} onClick={() => void extractExisting()} className={pillClass}>Extract details</button>
                      </>
                    )}
                  </div>
                  {canEdit && !current.hidden && (
                    <label className="mt-3 block text-xs font-medium text-slate-700">
                      <span className="mb-1 block">This document is a</span>
                      <select value={current.kind} disabled={working} onChange={(event) => void change(() => axiosClient.patch<JourneyDetail>(`${base}/files/${current._id}`, { kind: event.target.value }), "Document type updated.", "The document type could not be changed.")} className={inputClass}>
                        {stageSettings[stage].kinds.map((option) => <option key={option} value={option}>{fileKindLabels[option]}</option>)}
                      </select>
                    </label>
                  )}
                </div>
              )}
              {canEdit ? (
                <div className="rounded-xl border-2 border-dashed border-teal-600/30 bg-slate-50/80 p-4 text-center">
                  <p className="text-xs font-semibold text-slate-800">{current ? "Add another document" : "No email or document received for this stage yet"}</p>
                  <p className="mt-1 text-[11px] text-slate-500">Drop a file here or browse. JPG, PNG, WEBP or PDF; photos over 4 MB are compressed.</p>
                  <select aria-label="Document type to upload" value={kind} disabled={working} onChange={(event) => setUploadKind(event.target.value as FileKind)} className={`${inputClass} mt-3`}>
                    {stageSettings[stage].kinds.map((option) => <option key={option} value={option}>{fileKindLabels[option]}</option>)}
                  </select>
                  <button type="button" disabled={working} onClick={() => chooseFile(null)} className={`${primaryClass} mt-3`}><Upload size={13} /> Manual Upload</button>
                </div>
              ) : !current ? (
                <p className="rounded-xl bg-slate-50 p-4 text-center text-xs text-slate-500">No documents on this stage. Your role can view it but cannot upload to it.</p>
              ) : null}
            </div>

            <div className="space-y-3 md:col-span-7">
              {working && <p role="status" className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800"><span className="h-3 w-3 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />{progressLabels[busy as Exclude<Busy, "">]}</p>}
              {!working && notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
              {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
              {!canEdit && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">View only for your role.</p>}

              <StageActions
                key={`${stage}-${detail.data.insurer?.state ?? ""}`}
                stage={stage}
                detail={detail}
                current={fields}
                disabled={working}
                canEdit={canEdit}
                run={runAction}
                fetchPersonalMail={() => void fetchPersonalMail()}
                onCreateClaim={(prefill) => {
                  if (!detail.patientRecordId || !confirmDiscard()) return;
                  onClose();
                  onStartClaim?.(detail.patientRecordId, prefill);
                }}
              />

              <form onSubmit={(event) => void save(event)} className="space-y-2.5 rounded-lg border border-slate-200 p-3">
                <h4 className="text-xs font-semibold text-slate-800">Stage details</h4>
                {stage > 2 && <p className="text-[11px] text-slate-500">Reference details read from the documents. Saving them does not change the claim status; use the action above for that.</p>}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {stageFields(stage).map((field) => (
                    <DetailInput key={field.key} field={field} value={fields[field.key] ?? ""} disabled={!canEdit || working} onChange={(value) => { setEdited({ ...fields, [field.key]: value }); setNotice(""); }} />
                  ))}
                </div>
                {current && (
                  <details className="rounded-lg border border-slate-200 px-3 py-2">
                    <summary className="cursor-pointer text-xs font-medium text-slate-700">View Raw Extracted Text</summary>
                    <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] text-slate-600">{current.rawText || "No text has been extracted from this file yet."}</pre>
                  </details>
                )}
                {canEdit && (
                  <div className="flex justify-end gap-2">
                    {dirty && <button type="button" disabled={working} onClick={() => setEdited(null)} className={secondaryClass}>Discard</button>}
                    <button type="submit" disabled={working || !dirty} className={primaryClass}>Save & Update Stage</button>
                  </div>
                )}
              </form>

              <EmailThread key={stage} emails={detail.emails} stage={stage} hiddenCount={detail.hiddenEmails} />
              {detail.claimId && <p className="text-right text-xs"><Link to={`/claims/${detail.claimId}`} onClick={onClose} className="font-medium text-teal-800 underline">Open claim page</Link></p>}
            </div>
          </div>
        )}
      </section>
      {fullPreview && previewUrl && current && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/85 p-4" onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) setFullPreview(false); }}>
          <div className="relative flex max-h-full w-full max-w-5xl justify-center">
            <button type="button" aria-label="Close document preview" onClick={() => setFullPreview(false)} className="absolute -right-2 -top-2 z-10 rounded-full bg-white p-2 text-slate-700 shadow"><X size={18} /></button>
            {isPdf
              ? <iframe src={previewUrl} title={current.originalName} className="h-[85vh] w-full rounded-lg bg-white" />
              : <img src={previewUrl} alt={current.originalName} className="max-h-[85vh] max-w-full rounded-lg bg-white object-contain" />}
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
