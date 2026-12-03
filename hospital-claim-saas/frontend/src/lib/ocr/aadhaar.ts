import { preprocessRegion, type Region } from "./imagePrep";
import { withOcrReader, type OcrPage, type OcrReader } from "./recognize";
import { cleanAddressSegments, normalizeCareOf, toCleanText, toNameText, type OcrWord } from "./textClean";

export interface AadhaarDetails {
  fullName: string;
  dateOfBirth: string;
  gender: "MALE" | "FEMALE" | "OTHER" | "";
  address: string;
  uhid: string;
  /** False when the number was read but fails the Aadhaar check digit. */
  uhidChecked: boolean;
  rawText: string;
}

const verhoeffProduct = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const verhoeffPermutation = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function hasValidCheckDigit(digits: string): boolean {
  let check = 0;
  [...digits].reverse().forEach((digit, index) => {
    check = verhoeffProduct[check][verhoeffPermutation[index % 8][Number(digit)]];
  });
  return check === 0;
}

export function formatAadhaar(digits: string): string {
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8, 12)}`;
}

/**
 * Finds the 12-digit number, one line at a time. Texts are searched in the order given;
 * a number passing the check digit wins over an earlier one that fails it.
 */
export function findAadhaarNumber(texts: string[]): { number: string; checked: boolean } {
  let fallback = "";
  for (const text of texts) {
    for (const line of text.split(/\r?\n/)) {
      if (
        /\bV\s?I\s?D\b/i.test(line) ||
        /\benrol{1,2}ment\b/i.test(line) ||
        /\d{4}\s*\/\s*\d{5}\s*\/\s*\d{5}/.test(line) ||
        /\d{4}[\s.-]+\d{4}[\s.-]+\d{4}[\s.-]+\d{4}/.test(line) ||
        /\d{16}/.test(line)
      ) continue;
      for (const match of line.matchAll(/\b[2-9]\d{3}[\s.-]?\d{4}[\s.-]?\d{4}\b/g)) {
        const digits = match[0].replace(/\D/g, "");
        if (hasValidCheckDigit(digits)) return { number: formatAadhaar(digits), checked: true };
        fallback ||= formatAadhaar(digits);
      }
    }
  }
  return { number: fallback, checked: false };
}

const headerTerms = [
  "GOVERNMENT", "GOVT", "INDIA", "UNIQUE", "IDENTIFICATION", "AUTHORITY", "UIDAI", "AAM", "AADMI", "ADHIKAR",
  "AADHAAR", "AADHAR", "MAZHE", "OLAKH", "MERA", "PEHCHAN", "INFORMATION", "PROOF OF IDENTITY", "CITIZENSHIP",
  "ELECTRONICALLY GENERATED", "ENROLMENT", "ENROLLMENT", "ISSUE DATE", "ISSUED", "DOWNLOAD DATE", "SIGNATURE VALID",
  "VID", "HELP@", "WWW.", "1947", "DOWNLOAD",
];
const nameBlockedTerms = [...headerTerms, "DOB", "YEAR OF BIRTH", "YOB", "MALE", "FEMALE", "TRANSGENDER", "ADDRESS"];

// Short fragments that Hindi script above or beside the English name tends to produce.
// A list is used so that real short names (Om, Raj, Sri, Md) are kept.
const noiseTokens = new Set(["ie", "le", "lo", "to", "te", "je", "fe", "ii", "il", "li", "ll", "l", "i"]);

function normalizeLines(text: string): string[] {
  return text
    .replace(/[|_~•=]/g, " ")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function containsTerm(line: string, terms: string[]): boolean {
  return terms.some((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rightBoundary = /[A-Z0-9]$/i.test(term) ? "(?=$|[^A-Z0-9])" : "";
    return new RegExp(`(^|[^A-Z0-9])${escaped}${rightBoundary}`, "i").test(line);
  });
}

/**
 * Three four-digit words side by side on one baseline, for numbers that line text splits or crowds.
 * Runs of four groups are a VID and are ignored.
 */
export function findGroupedNumbers(lines: OcrWord[][]): string {
  const found: string[] = [];
  const groups = lines.flat().filter((word) => /^\d{4}$/.test(word.text.trim())).sort((a, b) => a.x0 - b.x0);
  const follows = (left: OcrWord, right: OcrWord): boolean => {
    const height = left.y1 - left.y0;
    const gap = right.x0 - left.x1;
    return Math.abs((left.y0 + left.y1) - (right.y0 + right.y1)) / 2 <= height * 0.5 && gap >= 0 && gap <= height * 2.5;
  };
  for (const first of groups) {
    if (groups.some((word) => follows(word, first))) continue;
    const run = [first];
    for (let next = groups.find((word) => follows(first, word)); next; next = groups.find((word) => follows(run[run.length - 1], word))) {
      run.push(next);
    }
    if (run.length === 3) found.push(run.map((word) => word.text.trim()).join(" "));
  }
  return found.join("\n");
}

export function cleanPersonName(line: string): string {
  const words = line
    .replace(/^\s*name\s*[:\-]\s*/i, "")
    .replace(/[^A-Za-z\s.'\-]/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/^['\-]+|['\-]+$/g, ""))
    .filter((word) => /[A-Za-z]/.test(word));
  while (words.length > 1 && noiseTokens.has(words[0].toLowerCase())) words.shift();
  return words.join(" ").replace(/^[.\s]+|[.\s]+$/g, "");
}

function nameFromLine(line: string): string {
  const english = (line.match(/[A-Za-z]/g) ?? []).length;
  const other = (line.match(/[^\x00-\x7F]/g) ?? []).length;
  if (english < 3 || english / (english + other) < 0.55) return "";
  if (containsTerm(line, nameBlockedTerms) || /^\W*(?:S\/O|D\/O|W\/O|C\/O|FATHER|HUSBAND|MOTHER)\b/i.test(line)) return "";
  const candidate = cleanPersonName(line);
  if (!/^[A-Za-z][A-Za-z\s.'\-]{1,45}$/.test(candidate)) return "";
  if (!candidate.split(" ").some((word) => word.replace(/\./g, "").length >= 3)) return "";
  if (containsTerm(candidate, nameBlockedTerms)) return "";
  return candidate.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

// OCR often misreads "DOB" beside Hindi text, for example as "pos" or "D0B".
const dobLabel = /\bDOB\b|\bD\.\s?O\.\s?B\b|\bDate\s+of\s+Birth\b|\bYear\s+of\s+Birth\b|\bYOB\b|\b[DP][O0][BS8]\b(?=\s*[:\-]?\s*\d)/i;
// The slashes of a date are sometimes lost, leaving eight digits.
const datePattern = /(?<!\d)(\d{2})\s?[\/.-]?\s?(\d{2})\s?[\/.-]?\s?((?:19|20)\d{2})(?!\d)/;
const genderWord = /\b(?:male|female|transgender)\b/i;

function findDateLine(lines: string[]): number {
  const labelled = lines.findIndex((line) => dobLabel.test(line));
  if (labelled >= 0) return labelled;
  // Without a readable label, a date just above the gender line is the date of birth.
  return lines.findIndex((line, index) =>
    datePattern.test(line) && !/issue|download|enrol/i.test(line) && lines.slice(index + 1, index + 3).some((next) => genderWord.test(next)));
}

function findName(lines: string[]): string {
  const dateIndex = findDateLine(lines);
  // The name sits above the date of birth, or above the gender when no date was read.
  const dobIndex = dateIndex >= 0 ? dateIndex : lines.findIndex((line) => genderWord.test(line));
  for (let index = dobIndex - 1; dobIndex > 0 && index >= Math.max(0, dobIndex - 3); index -= 1) {
    const name = nameFromLine(lines[index]);
    if (name) return name;
  }
  // e-Aadhaar letters carry the name in the "To" mailing block.
  const toIndex = lines.findIndex((line) => /^TO\b/i.test(line));
  if (toIndex < 0) return "";
  const candidates = [lines[toIndex].replace(/^TO\b\s*[:\-]?\s*/i, ""), ...lines.slice(toIndex + 1, toIndex + 4)];
  for (const line of candidates) {
    if (/^(?:S\/O|D\/O|W\/O|C\/O|ADDRESS)\b/i.test(line)) break;
    const name = nameFromLine(line);
    if (name) return name;
  }
  return "";
}

function findDateOfBirth(lines: string[]): string {
  const line = lines[findDateLine(lines)];
  if (!line) return "";
  const date = line.match(datePattern);
  const thisYear = new Date().getFullYear();
  if (date) {
    const [, day, month, year] = date;
    const value = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    const real = value.getUTCMonth() === Number(month) - 1 && value.getUTCDate() === Number(day);
    return real && Number(year) >= 1900 && Number(year) <= thisYear ? `${year}-${month}-${day}` : "";
  }
  const year = line.match(/(?:Year\s+of\s+Birth|YOB)\D{0,4}(\d{4})/i)?.[1];
  return year && Number(year) >= 1900 && Number(year) <= thisYear ? `${year}-01-01` : "";
}

function findGender(text: string): AadhaarDetails["gender"] {
  if (/\btransgender\b|ट्रांसजेंडर/i.test(text)) return "OTHER";
  if (/\bfemale\b/i.test(text) || /महिला|स्त्री/.test(text)) return "FEMALE";
  if (/\bmale\b/i.test(text) || /पुरुष/.test(text)) return "MALE";
  return "";
}

const careOf = /\b[SDWC]\/O\b/;

function cleanAddressLine(line: string): string {
  return normalizeCareOf(line)
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[`~|_§•;<>{}()\[\]"*^\\=]/g, " ")
    .replace(/\b(\d+)\s+(st|nd|rd|th)\b/gi, "$1$2")
    // Lone lowercase letters and stray punctuation are OCR noise; capitals such as "Block A" stay.
    .replace(/(^|\s)[a-z](?=\s|,|$)/g, "$1")
    .replace(/(^|\s)[:'!?@#+]+(?=\s|$)/g, "$1")
    .replace(/\s+([,.:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.:\-]+|[\s,\-]+$/g, "")
    .trim();
}

export function findAddress(text: string): string {
  const lines = normalizeLines(normalizeCareOf(text));
  const labelled = lines.findIndex((line) => /\baddress\b\s*[:\-]/i.test(line) || /^\W*address\b/i.test(line));
  const start = labelled >= 0 ? labelled : lines.findIndex((line) => careOf.test(line));
  if (start < 0) return "";

  const parts: string[] = [];
  for (const [offset, line] of lines.slice(start, start + 12).entries()) {
    if (/\bVID\b|\b1947\b|help@|www\.|\bdownload\b|\bmobile\b/i.test(line)) break;
    if (/\b[2-9]\d{3}\s\d{4}\s\d{4}\b/.test(line)) break;
    let part = offset === 0 ? line.replace(/^.*?\baddress\b\s*[:\-]?/i, "") : line;
    part = cleanAddressLine(part);
    if (!/[A-Za-z0-9]{2}/.test(part)) continue;
    const pin = /\b[1-9]\d{2}\s?\d{3}\b/.exec(part);
    if (pin) {
      parts.push(part.slice(0, pin.index) + pin[0].replace(/\s/g, ""));
      break;
    }
    parts.push(part);
  }
  let address = parts.join(", ").replace(/\s*,(\s*,)+/g, ",").replace(/,(?=\S)/g, ", ").replace(/\s{2,}/g, " ").trim();
  // A short fragment ahead of the care-of prefix is a misread label.
  const prefix = careOf.exec(address);
  if (prefix && prefix.index > 0 && prefix.index <= 20 && !/\d/.test(address.slice(0, prefix.index))) address = address.slice(prefix.index);
  return cleanAddressSegments(address);
}

export function parseAadhaarText(
  mainText: string,
  addressText = "",
  numberText = "",
  /** Confidence-filtered text for the name and address, plus numbers rebuilt from word positions. */
  clean: { name?: string; main?: string; address?: string; grouped?: string } = {},
): AadhaarDetails {
  const { number, checked } = findAadhaarNumber([numberText, mainText, addressText, clean.grouped ?? ""]);
  const rawText = [mainText, addressText, numberText && `--- Number pass ---\n${numberText}`]
    .map((part) => part.trim())
    .filter(Boolean)
    .join("\n");
  return {
    fullName: findName(normalizeLines(clean.name ?? mainText)) || findName(normalizeLines(mainText)),
    dateOfBirth: findDateOfBirth(normalizeLines(mainText)),
    gender: findGender(`${mainText}\n${addressText}`),
    address: findAddress(clean.address ?? addressText) || findAddress(clean.main ?? mainText),
    uhid: number,
    uhidChecked: checked,
    rawText,
  };
}

function layoutFor(ratio: number): { main: Region; address: Region | null; number: Region } {
  // The number pass covers the whole lower half, so margins around a card do not push the number out of it.
  // Front and back side by side.
  if (ratio > 1.65) {
    return { main: { x: 0, y: 0, w: 0.5, h: 1 }, address: { x: 0.5, y: 0, w: 0.5, h: 1 }, number: { x: 0, y: 0.5, w: 0.5, h: 0.5 } };
  }
  // Tall e-Aadhaar letter.
  if (ratio < 0.85) {
    return { main: { x: 0, y: 0.15, w: 0.5, h: 0.81 }, address: { x: 0.5, y: 0.65, w: 0.48, h: 0.31 }, number: { x: 0, y: 0.5, w: 0.55, h: 0.5 } };
  }
  return { main: { x: 0, y: 0, w: 1, h: 1 }, address: null, number: { x: 0, y: 0.5, w: 1, h: 0.5 } };
}

/** Digits-only pass over the lower half, falling back to the whole image when that finds nothing. */
export async function readNumberBand(reader: OcrReader, image: HTMLImageElement): Promise<OcrPage> {
  const region = layoutFor(image.naturalWidth / image.naturalHeight).number;
  const lower = await reader.read(preprocessRegion(image, region), "0123456789 ");
  if (findAadhaarNumber([lower.text, findGroupedNumbers(lower.lines)]).checked) return lower;
  const whole = await reader.read(preprocessRegion(image), "0123456789 ");
  return { text: `${lower.text}\n${whole.text}`, lines: [...lower.lines, ...whole.lines] };
}

export function readAadhaarImage(image: HTMLImageElement): Promise<AadhaarDetails> {
  const layout = layoutFor(image.naturalWidth / image.naturalHeight);
  return withOcrReader(async (reader) => {
    const main = await reader.read(preprocessRegion(image, layout.main));
    const address = layout.address ? await reader.read(preprocessRegion(image, layout.address)) : null;
    const numbers = await readNumberBand(reader, image);
    // Word positions from separate crops are grouped separately, since their coordinates differ.
    const grouped = [numbers, main, ...(address ? [address] : [])].map((page) => findGroupedNumbers(page.lines)).join("\n");
    return parseAadhaarText(main.text, address?.text ?? "", numbers.text, {
      name: toNameText(main.lines),
      main: toCleanText(main.lines),
      address: address ? toCleanText(address.lines) : "",
      grouped,
    });
  });
}
