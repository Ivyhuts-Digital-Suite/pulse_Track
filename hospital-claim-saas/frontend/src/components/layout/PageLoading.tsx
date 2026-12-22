/** Shown in the page area while a page's code loads; the sidebar and header stay in place. */
export function PageLoading() {
  return (
    <div role="status" className="flex items-center justify-center py-24 text-sm text-muted">
      <span className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-line-strong border-t-gold" />Loading…
    </div>
  );
}
