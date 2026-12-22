import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";
import { confirmEvent, type ConfirmDetail } from "../../lib/confirm";

/** Shows confirmDialog() requests above everything, in place of the browser's own confirm pop-up. */
export function ConfirmDialog() {
  const [request, setRequest] = useState<ConfirmDetail | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onRequest = (event: Event) => {
      event.preventDefault();
      const next = (event as CustomEvent<ConfirmDetail>).detail;
      // A second request while one is open declines the first.
      setRequest((open) => {
        open?.resolve(false);
        return next;
      });
    };
    window.addEventListener(confirmEvent, onRequest);
    return () => window.removeEventListener(confirmEvent, onRequest);
  }, []);

  const answer = (confirmed: boolean) => {
    request?.resolve(confirmed);
    setRequest(null);
  };

  useEffect(() => {
    if (!request) return;
    // A step that cannot be undone starts on Cancel, so that Enter does not take it by accident.
    (request.tone === "danger" ? cancelRef : confirmRef).current?.focus();
    // Captured first, so that Escape closes only this dialog and not the pop-up beneath it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      request.resolve(false);
      setRequest(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [request]);

  if (!request) return null;
  const danger = request.tone === "danger";
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-backdrop/80 p-4 backdrop-blur-[2px]" onMouseDown={(event) => event.target === event.currentTarget && answer(false)}>
      <section role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby={request.message ? "confirm-message" : undefined} className="w-full max-w-md rounded-2xl border border-gold/30 bg-surface p-5 shadow-2xl">
        <div className="flex items-start gap-3">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${danger ? "bg-rose-50 text-rose-700" : "bg-gold/15 text-gold"}`}><AlertTriangle size={18} /></span>
          <div className="min-w-0">
            <h2 id="confirm-title" className="text-sm font-semibold text-ink">{request.title}</h2>
            {request.message && <p id="confirm-message" className="mt-1 text-xs leading-relaxed text-muted">{request.message}</p>}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={() => answer(false)} className="inline-flex items-center rounded-lg border border-line-strong bg-surface-2 px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-3">{request.cancelLabel ?? "Cancel"}</button>
          <button ref={confirmRef} type="button" onClick={() => answer(true)} className={danger
            ? "inline-flex items-center rounded-lg bg-rose-700 px-4 py-2 text-xs font-semibold text-ink hover:bg-rose-800"
            : "inline-flex items-center rounded-lg bg-gold px-4 py-2 text-xs font-semibold text-on-gold hover:bg-gold-hover"}>{request.confirmLabel ?? "Confirm"}</button>
        </div>
      </section>
    </div>,
    document.body,
  );
}
