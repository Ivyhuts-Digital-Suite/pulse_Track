/** Documents on their own: view, zoom, download and step through them, without opening a stage form. */
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Download, ExternalLink, X, ZoomIn, ZoomOut } from "lucide-react";
import { axiosClient } from "../../api/axiosClient";
import { mimeTypeOf, needsFrame, previewBlob } from "../../lib/files";
import { fileKindLabels, stageShortTitles, type JourneyFile } from "../../types/journey";
import { errorMessage, pillClass, secondaryClass } from "./ui";

export interface PreviewItem {
  key: string;
  name: string;
  mimeType: string;
  /** What kind of document it is, and anything else worth saying under its name. */
  label: string;
  /** Where the API serves its content. */
  url: string;
  driveLink?: string | null;
  /** Why it cannot be shown, when it cannot. */
  blocked?: string;
}

/** The documents of a journey, as the viewer takes them. */
export function journeyPreviewItems(journeyId: string, files: JourneyFile[]): PreviewItem[] {
  return files.map((file) => ({
    key: file._id,
    name: file.originalName,
    mimeType: file.mimeType,
    label: `${fileKindLabels[file.kind]} · ${stageShortTitles[file.stage]}${file.verified ? " · Verified" : ""}`,
    url: `/journeys/${journeyId}/files/${file._id}?inline=true`,
    driveLink: file.hidden ? null : file.driveLink,
    blocked: file.hidden
      ? file.source === "EMAIL" ? "Your account cannot open this email document." : "Your account cannot open documents stored in Google Drive."
      : file.stored ? undefined : "No copy is stored. Open it in Gmail, or upload it again from its stage.",
  }));
}

const zoomSteps = [1, 1.5, 2, 3, 4];

/** One document. It is remounted for each, so nothing of the last one stays on screen. */
function Page({ item, onFailure, controls }: { item: PreviewItem; onFailure?: (failure: unknown, item: PreviewItem) => void; controls: (parts: { tools: JSX.Element; body: JSX.Element }) => JSX.Element }) {
  const [view, setView] = useState<{ url: string; type: string } | null>(null);
  /** The file as it is stored, which is what gets downloaded. A preview may be a converted copy. */
  const [original, setOriginal] = useState<Blob | null>(null);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const { url: source, name, mimeType, blocked } = item;
  const zoom = zoomSteps[step];

  useEffect(() => {
    if (blocked) return;
    let url = "";
    let cancelled = false;
    axiosClient.get<Blob>(source, { responseType: "blob" })
      .then(async ({ data }) => {
        if (cancelled) return;
        setOriginal(data);
        // Mail does not always say what a file is, so its name decides when it can.
        const type = mimeTypeOf({ name, type: mimeType }) || data.type;
        const shown = await previewBlob(type === data.type ? data : new Blob([data], { type }), type);
        if (cancelled) return;
        url = URL.createObjectURL(shown);
        setView({ url, type: shown.type });
      })
      .catch((failure: unknown) => {
        if (cancelled) return;
        setError(errorMessage(failure, "The document preview could not be loaded."));
        onFailure?.(failure, item);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
    // A new document is a new Page, so only its address matters here.
  }, [blocked, source]);

  function download(): void {
    if (!original) return;
    const url = URL.createObjectURL(original);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  }

  const frame = view ? needsFrame(view.type) : false;

  return controls({
    tools: (
      <>
        {view && !frame && (
          <>
            <button type="button" aria-label="Zoom out" disabled={step === 0} onClick={() => setStep(step - 1)} className={pillClass}><ZoomOut size={14} /></button>
            <span className="w-10 text-center text-xs tabular-nums text-slate-600">{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label="Zoom in" disabled={step === zoomSteps.length - 1} onClick={() => setStep(step + 1)} className={pillClass}><ZoomIn size={14} /></button>
          </>
        )}
        {!blocked && <button type="button" disabled={!original} onClick={download} className={pillClass}><Download size={14} /> Download</button>}
        {item.driveLink && <a href={item.driveLink} target="_blank" rel="noreferrer" className={pillClass}><ExternalLink size={14} /> Open in Drive</a>}
      </>
    ),
    body: blocked || error ? (
      <p role="alert" className="flex h-full items-center justify-center px-6 text-center text-sm text-slate-600">{blocked || error}</p>
    ) : !view ? (
      <p className="flex h-full items-center justify-center text-sm text-slate-500">Loading preview…</p>
    ) : frame ? (
      <iframe src={view.url} title={name} className="h-full w-full rounded-lg bg-white" />
    ) : step === 0 ? (
      <img src={view.url} alt={name} className="h-full w-full object-contain" />
    ) : (
      <img src={view.url} alt={name} className="mx-auto max-w-none" style={{ width: `${zoom * 100}%` }} />
    ),
  });
}

export function DocumentPreview({ items, startKey, onClose, onFailure }: {
  items: PreviewItem[];
  startKey: string;
  onClose: () => void;
  onFailure?: (failure: unknown, item: PreviewItem) => void;
}) {
  const [key, setKey] = useState(startKey);
  const index = Math.max(0, items.findIndex((item) => item.key === key));
  const item = items[index];

  const go = useCallback((by: number) => {
    const next = items[index + by];
    if (next) setKey(next.key);
  }, [items, index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft") go(-1);
      else if (event.key === "ArrowRight") go(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  if (!item) return null;

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-4" onMouseDown={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={`Preview of ${item.name}`} className="flex h-full max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <Page key={item.key} item={item} onFailure={onFailure} controls={({ tools, body }) => (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <div className="min-w-0">
                <h2 className="break-all text-sm font-semibold text-slate-900">{item.name}</h2>
                <p className="text-[11px] text-slate-500">{item.label} · <span className="font-semibold text-slate-700">{index + 1} of {items.length}</span></p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {tools}
                <button type="button" aria-label="Close document preview" autoFocus onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={18} /></button>
              </div>
            </header>
            <div className="min-h-0 flex-1 overflow-auto bg-slate-100 p-3">{body}</div>
          </>
        )} />
        <footer className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-2.5">
          <button type="button" disabled={index === 0} onClick={() => go(-1)} className={secondaryClass}><ArrowLeft size={14} /> Previous</button>
          <button type="button" disabled={index === items.length - 1} onClick={() => go(1)} className={secondaryClass}>Next <ArrowRight size={14} /></button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
