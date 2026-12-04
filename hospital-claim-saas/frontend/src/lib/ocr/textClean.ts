/** Cleans OCR output using per-word confidence and the shape of each word. */

export interface OcrWord {
  text: string;
  confidence: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

const minimumConfidence = 55;
// A well formed word such as a surname or locality is given more benefit of the doubt.
const minimumWellFormedConfidence = 40;
const shortLeadingConfidence = 80;

// Words that decide how a line is interpreted are never discarded.
const keywords = /^(?:dob|d\.o\.b\.?|date|birth|year|male|female|transgender|address:?|vid:?|enrol{1,2}ment|name:?|to|[sdwc]\/[o0]:?|government|india|aadhaa?r|adhaa?r)$/i;

// Short names that are real, so they are kept even when read with modest confidence.
const shortNames = new Set(["om", "md", "mr", "raj", "sri", "ram", "jai", "dev", "ali", "anu", "sai", "ana", "ravi", "k", "mo"]);

// Short words that belong in Indian addresses.
const addressWords = new Set([
  "no", "rd", "po", "ps", "st", "dr", "mg", "nr", "bk", "kh", "of", "at", "to", "h", "e", "w", "n", "s",
  "near", "opp", "new", "old", "via", "po:", "lane", "ward", "flat", "sec", "tal", "teh", "gali", "dist",
]);

export function isWordKept(word: Pick<OcrWord, "text" | "confidence">): boolean {
  const text = word.text.trim();
  if (!text) return false;
  if (word.confidence >= minimumConfidence) return true;
  if (keywords.test(text.replace(/^[^A-Za-z]+|[^A-Za-z:\/0]+$/g, ""))) return true;
  // Dates, PIN codes, ID groups, amounts and references are validated by their pattern later.
  if ((text.match(/\d/g) ?? []).length >= 3 || /^[:\-=\/]$/.test(text)) return true;
  return word.confidence >= minimumWellFormedConfidence && /^[A-Z][a-z]{3,}[,.:]?$/.test(text);
}

export function toCleanText(lines: OcrWord[][]): string {
  return lines
    .map((words) => words.filter(isWordKept).map((word) => word.text).join(" "))
    .filter((line) => line.trim())
    .join("\n");
}

/** Clean text for locating names: also drops a doubtful 1 to 3 character fragment before a proper word. */
export function toNameText(lines: OcrWord[][]): string {
  return toCleanText(lines.map((line) => {
    const words = line.filter(isWordKept);
    while (words.length > 1) {
      const [first, second] = words;
      const doubtful = /^[A-Za-z|\\\/]{1,3}$/.test(first.text) &&
        !shortNames.has(first.text.toLowerCase()) &&
        !keywords.test(first.text) &&
        first.confidence < shortLeadingConfidence;
      if (!doubtful || !/^[A-Z][a-z]{2,}/.test(second.text)) break;
      words.shift();
    }
    return words;
  }));
}

export function normalizeCareOf(text: string): string {
  return text.replace(
    /(^|[\s,.:;])(?:(?:5{1,2}|S5|S)\s?\/\s?[O0o]|S0|([DWC])\s?\/\s?[O0o]|([DWC])0)(?![A-Za-z0-9])\s*[:;.\-]*\s*(?=[A-Z])/g,
    (_match, before: string, slashed?: string, joined?: string) => `${before}${slashed ?? joined ?? "S"}/O: `,
  );
}

function isNonsense(token: string, allCaps: boolean): boolean {
  if (/^[-&\/]$/.test(token)) return false;
  const word = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
  if (!word) return true;
  if (/^[SDWC]\/O$/.test(word)) return false;
  if (/^[A-Za-z]0{2,}$/.test(word)) return true;
  if (/\d/.test(word)) return false;
  if (addressWords.has(word.toLowerCase())) return false;
  // Capitals inside a word, as in "PIges".
  if (/[a-z][A-Z]/.test(word) || /^[A-Z]{2,}[a-z]/.test(word)) return true;
  // Single capitals are block or wing letters.
  if (word.length === 1) return !/[A-Z]/.test(word);
  if (word.length === 2) return true;
  return !allCaps && word.length === 3 && /^[A-Z]{3}$/.test(word);
}

/** Removes the fragments left when English OCR reads Devanagari, segment by segment. */
export function cleanAddressSegments(address: string): string {
  const letters = address.replace(/[^A-Za-z]/g, "");
  const allCaps = letters.length > 0 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.8;
  return address
    .replace(/\bNo\.?\s*,\s*(?=\d)/g, "No ")
    .split(",")
    .map((segment) => {
      const tokens = segment.trim().split(/\s+/).filter(Boolean);
      const kept = tokens.filter((token) => !isNonsense(token, allCaps));
      const dropped = tokens.length - kept.length;
      // One short leftover among several fragments is itself most likely noise.
      if (dropped >= 3 && kept.length <= 1 && (kept[0]?.length ?? 0) <= 4) return "";
      return kept.join(" ");
    })
    .filter((segment) => /[A-Za-z0-9]/.test(segment))
    .join(", ");
}
