import type { JourneyFile } from "../types/journey";

/** The ID proof types the claim form offers, and words that identify each on a card or its file name. */
const kinds: Array<[string, RegExp]> = [
  ["Aadhaar Card", /aadh?aa?r|\badhar|\buidai\b|unique identification authority|enrol?ment no/i],
  ["PAN Card", /\bpan\b|permanent account number|income tax department/i],
  ["Passport", /passport|republic of india.{0,40}type\s*p\b/i],
  ["Voter ID", /voter|election commission|electors? photo identity|\bepic\b/i],
  ["Driving Licence", /driving licen[cs]e|\bdl\s*no\b|transport department/i],
];

/**
 * The kind of government ID among a journey's stage 1 documents, from the file name or the text read from it.
 * An ID card that names no kind but carries a 12-digit number grouped in fours is an Aadhaar card.
 * Empty when there is no ID document, or its kind cannot be told.
 */
export function detectIdProof(files: JourneyFile[]): string {
  const cards = files.filter((file) => file.stage === 1 && (file.kind === "GOV_ID" || file.idCard));
  for (const file of cards) {
    const text = `${file.originalName.replace(/[_.-]+/g, " ")}\n${file.rawText ?? ""}`;
    const found = kinds.find(([, pattern]) => pattern.test(text));
    if (found) return found[0];
  }
  return cards.some((file) => /\b[2-9]\d{3}\s\d{4}\s\d{4}\b/.test(file.rawText ?? "")) ? "Aadhaar Card" : "";
}
