/** An in-app replacement for window.confirm, shown by the ConfirmDialog mounted in the layout. */
export interface ConfirmRequest {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger" for steps that cannot be undone. */
  tone?: "default" | "danger";
}

export const confirmEvent = "confirm-request";

export type ConfirmDetail = ConfirmRequest & { resolve: (confirmed: boolean) => void };

/** Asks the user to confirm. Resolves to false when cancelled, or when no dialog is mounted to ask. */
export function confirmDialog(request: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const detail: ConfirmDetail = { ...request, resolve: (confirmed) => { answered = true; resolve(confirmed); } };
    const event = new CustomEvent<ConfirmDetail>(confirmEvent, { detail, cancelable: true });
    // The dialog cancels the event to say it has taken the request.
    if (window.dispatchEvent(event) && !answered) resolve(false);
  });
}
