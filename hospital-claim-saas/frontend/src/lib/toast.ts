/** Success messages shown at the bottom of the screen, above any pop-up. */
export const successToastEvent = "success-toast";

export function showSuccess(message: string): void {
  window.dispatchEvent(new CustomEvent(successToastEvent, { detail: message }));
}

/** How long a small pop-up stays open after a success, so that the result can be seen. */
export const closeDelay = 800;
