import type { JourneyDetail } from "../../types/journey";

/**
 * An amount the insurer explicitly calls approved, sanctioned or authorised. Requested, claimed and estimated
 * amounts are never taken, and a bare "approved" with no amount gives nothing.
 */
const approvedPattern = /(?:(?:total |final |net )?(?:approved|sanctioned|authori[sz]ed|admissible) (?:claim )?amount|amount (?:approved|sanctioned|authori[sz]ed)|(?:approved|sanctioned|authori[sz]ed) (?:for|up ?to))\s*(?:is|of)?\s*[:\-=]?\s*(?:rs\.?|inr|₹)?\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i;

export function approvedAmountIn(text: string): number | undefined {
  const match = approvedPattern.exec(text.replace(/\s+/g, " "));
  const value = match ? Number(match[1].replace(/,/g, "")) : NaN;
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** The approved amount in the newest insurer letter on stage 3, else in the insurer's latest reply email. */
export function approvedAmountHint(detail: JourneyDetail): { amount: number; source: string } | null {
  const letters = detail.files.filter((file) => file.stage === 3 && file.rawText).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  for (const letter of letters) {
    const amount = approvedAmountIn(letter.rawText);
    if (amount !== undefined) return { amount, source: letter.originalName };
  }
  const suggested = detail.data.insurer?.suggestion?.amount;
  return suggested ? { amount: suggested, source: "the insurer's reply email" } : null;
}
