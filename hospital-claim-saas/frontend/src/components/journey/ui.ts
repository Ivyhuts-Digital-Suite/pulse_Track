import axios from "axios";

export const inputClass = "w-full rounded-lg border border-line bg-surface-2 px-3.5 py-2 text-sm text-ink transition focus:border-gold/70 focus:outline-none focus:ring-2 focus:ring-gold/25 disabled:bg-surface-2 disabled:text-muted";
export const pillClass = "inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-3 disabled:opacity-50";
export const primaryClass = "inline-flex items-center gap-1.5 rounded-lg bg-gold px-4 py-2 text-xs font-semibold text-on-gold shadow-sm hover:bg-gold-hover disabled:opacity-50";
/** A secondary action that should still stand out: gold-tinted outline. */
export const accentClass = "inline-flex items-center gap-1.5 rounded-lg border border-gold/40 bg-gold/10 px-4 py-2 text-xs font-semibold text-gold transition-colors hover:border-gold/60 hover:bg-gold/20 disabled:opacity-50";
/** A quiet action, such as dismissing: no border, a faint red tint on hover. */
export const ghostClass = "inline-flex items-center gap-1.5 rounded-lg border border-transparent px-3 py-2 text-xs font-medium text-muted transition-colors hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50";
export const secondaryClass = "inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-surface-2 px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-3 disabled:opacity-50";

export function errorMessage(failure: unknown, fallback: string): string {
  if (axios.isAxiosError(failure)) return (failure.response?.data as { message?: string } | undefined)?.message || fallback;
  return failure instanceof Error && failure.message ? failure.message : fallback;
}

export function formatAmount(value: number | null | undefined): string {
  return value === null || value === undefined
    ? "—"
    : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);
}

export function formatDateTime(value: string | undefined): string {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

/** Reads an amount typed with commas or a currency sign. Returns undefined when empty or invalid. */
export function toAmount(value: string): number | undefined {
  const text = value.replace(/rs\.?|inr|₹|,|\s/gi, "");
  if (!text) return undefined;
  const number = Number(text);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export interface FailureDetails {
  code?: string;
  message?: string;
  existingPatient?: { patientId: string; fullName: string };
}

/** What the server said about a failed request, including requests that expected a file back. */
export async function failureDetails(failure: unknown): Promise<FailureDetails> {
  const data = (failure as { response?: { data?: unknown } } | undefined)?.response?.data;
  if (!(data instanceof Blob)) return (data ?? {}) as FailureDetails;
  try {
    return JSON.parse(await data.text()) as FailureDetails;
  } catch {
    return {};
  }
}

/** The email was filed or dismissed elsewhere, so it should leave the pending list. */
export const isNoLongerWaiting = (code: string | undefined): boolean => code === "ALREADY_FILED" || code === "NOT_WAITING";

export const goneMessage = (code: string | undefined): string => code === "ALREADY_FILED"
  ? "That email has already been filed. It has been removed from the pending list."
  : "That email is no longer waiting. It has been removed from the pending list.";
