import axios from "axios";

export const inputClass = "w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 transition focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 disabled:bg-slate-50 disabled:text-slate-600";
export const pillClass = "inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
export const primaryClass = "inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50";
export const secondaryClass = "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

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
