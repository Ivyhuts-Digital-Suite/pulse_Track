/** The full-screen document viewer, loaded the first time a document is opened rather than with the app. */
import { lazy, Suspense, type ComponentProps } from "react";
import { createPortal } from "react-dom";

const Viewer = lazy(() => import("./DocumentPreview").then((module) => ({ default: module.DocumentPreview })));

function Opening() {
  return createPortal(
    <div role="status" className="fixed inset-0 z-[60] flex items-center justify-center bg-backdrop/80">
      <span className="inline-flex items-center gap-2 rounded-full bg-surface-3 px-3 py-1.5 text-xs font-medium text-ink">
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-line-strong border-t-gold" />Opening document…
      </span>
    </div>,
    document.body,
  );
}

export function DocumentPreview(props: ComponentProps<typeof Viewer>) {
  return <Suspense fallback={<Opening />}><Viewer {...props} /></Suspense>;
}
