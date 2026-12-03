import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from "react";
import { createPortal } from "react-dom";
import axios from "axios";
import { Eye, FileText, Mail, Upload, X } from "lucide-react";
import { Link } from "react-router-dom";
import { axiosClient } from "../../api/axiosClient";
import { allowedMimeTypes, documentTypeLabels, documentTypes, maximumFileSize } from "../../data/documents";
import { decisionOptions, groupFields, stepSettings, type DetailField } from "../../data/stageFields";
import { extractFromDocument } from "../../lib/ocr/documentText";
import { compressImage } from "../../lib/ocr/imagePrep";
import type { ClaimDocument, PatientClaimJourney, StepDetail, StepDocument, StepRecordStatus } from "../../types";

const uploadTypes = allowedMimeTypes.filter((type) => type !== "image/gif");
const inputClass = "w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 disabled:bg-slate-50 disabled:text-slate-600";
const pillClass = "inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";

function errorMessage(failure: unknown, fallback: string): string {
  if (axios.isAxiosError(failure)) return (failure.response?.data as { message?: string } | undefined)?.message || fallback;
  return failure instanceof Error && failure.message ? failure.message : fallback;
}

function DetailInput({ field, value, disabled, onChange }: { field: DetailField; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const shared = { value, disabled, className: inputClass };
  return (
    <label className="block text-xs font-medium text-slate-700">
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

export function StageDetailModal({
  journey,
  stepKey,
  stepNumber,
  title,
  trackName,
  statusLabel,
  statusClass,
  onStartClaim,
  onUploaded,
  onSaved,
  onRemoved,
  onClose,
}: {
  journey: PatientClaimJourney;
  stepKey: string;
  stepNumber: number;
  title: string;
  trackName: string;
  statusLabel: string;
  statusClass: string;
  onStartClaim?: (patientId: string) => void;
  onUploaded: (document: StepDocument) => void;
  onSaved: (status: StepRecordStatus) => void;
  onRemoved: (documentId: string, recordCleared: boolean) => void;
  onClose: () => void;
}) {
  const { group, docType: defaultType } = stepSettings[stepKey];
  const [detail, setDetail] = useState<StepDetail | null>(null);
  const [current, setCurrent] = useState<ClaimDocument | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [rawText, setRawText] = useState("");
  const [docType, setDocType] = useState<ClaimDocument["docType"]>(defaultType);
  const [previewUrl, setPreviewUrl] = useState("");
  const [busy, setBusy] = useState<"" | "loading" | "uploading" | "reading" | "saving" | "removing">(journey.isAwaitingClaim ? "" : "loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [dirty, setDirty] = useState(false);
  const [fullPreview, setFullPreview] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const base = `/claims/${journey.claimId}`;

  /** Shows the newest file for the step, with saved details when they belong to it. */
  const load = useCallback(async (): Promise<ClaimDocument | null> => {
    const { data } = await axiosClient.get<StepDetail>(`${base}/steps/${stepKey}`);
    const newest = data.documents[data.documents.length - 1] ?? null;
    const saved = data.record && (!newest || data.record.documentId === newest._id) ? data.record : null;
    setDetail(data);
    setCurrent(newest);
    setFields(saved?.fields ?? {});
    setRawText(saved?.rawText ?? "");
    setDirty(false);
    return newest;
  }, [base, stepKey]);

  useEffect(() => {
    if (journey.isAwaitingClaim) return;
    load()
      .catch((failure: unknown) => setError(errorMessage(failure, "Unable to load this step.")))
      .finally(() => setBusy(""));
  }, [journey.isAwaitingClaim, load]);

  useEffect(() => {
    if (!current) {
      setPreviewUrl("");
      return;
    }
    let url = "";
    let cancelled = false;
    axiosClient.get<Blob>(`${base}/documents/${current._id}/file?inline=true`, { responseType: "blob" })
      .then(({ data }) => {
        if (cancelled) return;
        url = URL.createObjectURL(data);
        setPreviewUrl(url);
      })
      .catch(() => !cancelled && setError("The document preview could not be loaded."));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
      setPreviewUrl("");
    };
  }, [base, current?._id]);

  const working = busy !== "";
  const close = useCallback(() => {
    if (busy === "uploading" || busy === "saving" || busy === "removing") return;
    if (dirty && !window.confirm("Close without saving these details?")) return;
    onClose();
  }, [busy, dirty, onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (fullPreview) setFullPreview(false);
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, fullPreview]);

  async function readInto(file: Blob): Promise<void> {
    setBusy("reading");
    setNotice("");
    try {
      const result = await extractFromDocument(file, group);
      const found = Object.values(result.fields).filter(Boolean).length;
      setFields(result.fields);
      setRawText(result.rawText);
      setDirty(true);
      setNotice(found ? `Extracted ${found} of ${groupFields[group].length} details. Check them against the document, then save.` : "No details could be read automatically. Enter them from the document, then save.");
    } catch {
      setDirty(true);
      setNotice("The document was kept, but automatic reading failed. Enter the details manually, then save.");
    }
  }

  async function upload(selected: File): Promise<void> {
    setError("");
    if (!uploadTypes.includes(selected.type)) return setError("Upload a JPG, PNG, WEBP or PDF file.");
    if (selected.type === "application/pdf" && selected.size > maximumFileSize) return setError("PDF files must be 4 MB or smaller.");
    setBusy("uploading");
    try {
      const file = selected.type.startsWith("image/") ? await compressImage(selected, maximumFileSize) : selected;
      const form = new FormData();
      form.append("docType", docType);
      form.append("journeyStep", stepKey);
      form.append("file", file);
      const { data } = await axiosClient.post<ClaimDocument>(`${base}/documents`, form, { headers: { "Content-Type": "multipart/form-data" } });
      onUploaded({ _id: data._id, originalName: data.originalName, journeyStep: stepKey });
      await load();
      // The original is read, since it is sharper than a compressed copy.
      await readInto(selected);
    } catch (failure) {
      setError(errorMessage(failure, "Upload failed. Check the file and try again."));
    } finally {
      setBusy("");
    }
  }

  async function extractExisting(): Promise<void> {
    if (!current) return;
    setError("");
    setBusy("reading");
    try {
      const { data } = await axiosClient.get<Blob>(`${base}/documents/${current._id}/file`, { responseType: "blob" });
      await readInto(data.type === current.mimeType ? data : new Blob([data], { type: current.mimeType }));
    } catch (failure) {
      setError(errorMessage(failure, "The document could not be opened."));
    } finally {
      setBusy("");
    }
  }

  async function save(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!current) return;
    setError("");
    setBusy("saving");
    try {
      const { data } = await axiosClient.put<{ status: StepRecordStatus }>(`${base}/steps/${stepKey}`, {
        documentId: current._id,
        fields,
        rawText: rawText.slice(0, 30000),
      });
      onSaved(data.status);
      await load();
      setNotice("Saved. This step has been updated.");
      window.dispatchEvent(new CustomEvent("claims-updated"));
    } catch (failure) {
      setError(errorMessage(failure, "The details could not be saved."));
    } finally {
      setBusy("");
    }
  }

  async function remove(): Promise<void> {
    if (!current) return;
    if (!window.confirm(`Remove "${current.originalName}" from this stage? Details saved from this file will be cleared. The file stays in the claim's document vault.`)) return;
    setError("");
    setNotice("");
    setBusy("removing");
    try {
      const { data } = await axiosClient.delete<{ recordCleared: boolean }>(`${base}/steps/${stepKey}/documents/${current._id}`);
      onRemoved(current._id, data.recordCleared);
      const remaining = await load();
      setNotice(remaining ? "Removed. An earlier file on this stage is now shown." : "Removed. The file is still in the claim's document vault.");
      window.dispatchEvent(new CustomEvent("claims-updated"));
    } catch (failure) {
      setError(errorMessage(failure, "The document could not be removed."));
    } finally {
      setBusy("");
    }
  }

  function chooseFile(): void {
    if (!fileInputRef.current) return;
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
    if (file && detail?.canEdit && !working) void upload(file);
  }

  const canEdit = detail?.canEdit === true;
  const isPdf = current?.mimeType === "application/pdf";
  const savedForCurrent = Boolean(detail?.record && current && detail.record.documentId === current._id);
  const hasDetails = savedForCurrent || dirty;
  const progress = busy === "uploading" ? "Uploading document…" : busy === "reading" ? "Reading document…" : busy === "saving" ? "Saving…" : busy === "removing" ? "Removing…" : "";
  const uploader = current && typeof current.uploadedBy === "object" ? current.uploadedBy?.name : undefined;

  const typeSelect = (
    <label className="block text-left text-xs font-medium text-slate-700">
      <span className="mb-1 block">Document type</span>
      <select value={docType} disabled={working} onChange={(event) => setDocType(event.target.value as ClaimDocument["docType"])} className={inputClass}>
        {documentTypes.map((type) => <option key={type} value={type}>{documentTypeLabels[type]}</option>)}
      </select>
    </label>
  );

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-[2px] sm:items-center" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section role="dialog" aria-modal="true" aria-labelledby="stage-detail-title" onDragOver={(event) => event.preventDefault()} onDrop={handleDrop} className="my-auto w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div>
            <h2 id="stage-detail-title" className="text-lg font-semibold text-slate-900">Stage {stepNumber} · {title}</h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{trackName}</span>
              <span className="text-slate-300" aria-hidden="true">•</span>
              <span>{journey.patientName} · {journey.claimNumber}</span>
              <span className={`rounded-full bg-slate-100 px-2 py-0.5 ${statusClass}`}>{statusLabel}</span>
            </p>
          </div>
          <button type="button" aria-label="Close" autoFocus onClick={close} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={18} /></button>
        </div>
        <input ref={fileInputRef} type="file" accept={uploadTypes.join(",")} onChange={handleFile} className="sr-only" tabIndex={-1} aria-hidden="true" />

        {journey.isAwaitingClaim ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">This patient has no claim yet. Start the claim to add documents to its stages.</p>
            <button type="button" onClick={() => { onClose(); if (journey.patientProfile) onStartClaim?.(journey.patientProfile.patientId); }} className="mt-4 rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800">Start Claim</button>
          </div>
        ) : busy === "loading" ? (
          <p className="p-8 text-center text-sm text-slate-500">Loading stage…</p>
        ) : !current ? (
          <div className="p-6">
            <div className="rounded-xl border-2 border-dashed border-teal-600/30 bg-slate-50/80 p-8 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-700"><Upload size={22} /></span>
              <p className="mt-3 text-sm font-semibold text-slate-800">No email or document received for this stage yet</p>
              {canEdit ? (
                <>
                  <p className="mt-1 text-xs text-slate-500">Drop a file here or browse. JPG, PNG, WEBP or PDF; photos over 4 MB are compressed.</p>
                  <div className="mx-auto mt-4 max-w-xs">{typeSelect}</div>
                  <button type="button" disabled={working} onClick={chooseFile} className="mt-3 rounded-full bg-teal-700 px-5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-60">Manual Upload / Update</button>
                </>
              ) : detail ? (
                <p className="mt-1 text-xs text-slate-500">Your role can view this stage but cannot upload to it.</p>
              ) : null}
              {!progress && notice && <p role="status" className="mt-3 text-xs font-medium text-emerald-800">{notice}</p>}
              {progress && <p role="status" className="mt-3 text-xs font-medium text-teal-800">{progress}</p>}
              {error && <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p>}
            </div>
          </div>
        ) : (
          <form onSubmit={(event) => void save(event)}>
            <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-12">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/80 p-4 md:col-span-5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-medium text-sky-800">
                  {current.source === "EMAIL" ? <><Mail size={12} /> Received via Email</> : <><Upload size={12} /> Uploaded by Operator</>}
                </span>
                <div className="mt-3 rounded-lg border border-slate-200 bg-white p-2 shadow-sm">
                  {!previewUrl ? (
                    <p className="flex h-48 items-center justify-center text-xs text-slate-500">Loading preview…</p>
                  ) : isPdf ? (
                    <iframe src={previewUrl} title={current.originalName} className="h-64 w-full rounded-md" />
                  ) : (
                    <img src={previewUrl} alt={current.originalName} className="max-h-64 w-full rounded-md object-contain" />
                  )}
                </div>
                <p className="mt-2 flex items-center gap-1.5 break-all text-xs text-slate-600"><FileText size={13} className="shrink-0" /> {current.originalName}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{uploader ? `${uploader} · ` : ""}{new Date(current.uploadedAt).toLocaleString()}{detail && detail.documents.length > 1 ? ` · ${detail.documents.length} files on this stage` : ""}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" disabled={!previewUrl} onClick={() => setFullPreview(true)} className={pillClass}><Eye size={14} /> Preview Full Document</button>
                  {canEdit && <button type="button" disabled={working} onClick={chooseFile} className={pillClass}>Replace</button>}
                  {canEdit && <button type="button" disabled={working} onClick={() => void remove()} className={`${pillClass} !border-rose-300 !text-rose-700 hover:!bg-rose-50`}>Remove</button>}
                  {canEdit && <button type="button" disabled={working} onClick={() => void extractExisting()} className={pillClass}>{hasDetails ? "Extract again" : "Extract details"}</button>}
                </div>
                {canEdit && <div className="mt-3">{typeSelect}</div>}
              </div>

              <div className="space-y-3 md:col-span-7">
                {progress && <p role="status" className="inline-flex items-center gap-2 rounded-full bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800"><span className="h-3 w-3 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />{progress}</p>}
                {!progress && notice && <p role="status" className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p>}
                {!progress && !notice && !hasDetails && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">No details saved for this file yet.</p>}
                {groupFields[group].map((field) => (
                  <DetailInput key={field.key} field={field} value={fields[field.key] ?? ""} disabled={!canEdit || working} onChange={(value) => { setFields((previous) => ({ ...previous, [field.key]: value })); setDirty(true); setNotice(""); }} />
                ))}
                <details className="rounded-lg border border-slate-200 px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-slate-700">View Raw Extracted Text</summary>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[11px] text-slate-600">{rawText || "No text has been extracted yet."}</pre>
                </details>
                {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
              <p className="text-xs text-slate-500">
                {canEdit ? "Saving updates this stage only. " : "View only for your role. "}
                <Link to={journey.actionUrl} className="font-medium text-teal-800 underline">Open claim workflow</Link>
              </p>
              <div className="flex items-center gap-3">
                <button type="button" onClick={close} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Close</button>
                {canEdit && <button type="submit" disabled={working} className="rounded-lg bg-teal-700 px-5 py-2 text-sm font-medium text-white shadow-sm hover:bg-teal-800 disabled:opacity-60">{busy === "saving" ? "Saving…" : "Save & Update Stage"}</button>}
              </div>
            </div>
          </form>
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
