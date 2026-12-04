/** Works out who a set of emailed documents is about. */
import { findAadhaarNumber, parseAadhaarText, cleanPersonName, type AadhaarDetails } from "./aadhaar";
import { looksLikeAadhaar, mentionsAadhaar } from "./stageExtractors";

export interface ReadDocument {
  name: string;
  text: string;
  /** Stage 1 details found by label. */
  fields: Record<string, string>;
  /** Present when an image was read as an ID card. */
  card?: AadhaarDetails;
}

export interface PatientDraft {
  fullName: string;
  uhid: string;
  dateOfBirth: string;
  gender: AadhaarDetails["gender"];
  address: string;
  fields: Record<string, string>;
}

export const isIdName = (name: string): boolean => mentionsAadhaar(name) || /identity|passport|voter|(^|[^a-z])(id|pan)([^a-z]|$)/i.test(name);

/** Some documents print an ID number with a space between every digit. */
const joinDigits = (text: string): string => text.replace(/(?<!\d ?)(?:\d[ \t]){11}\d(?![ \t]?\d)/g, (run) => run.replace(/\s/g, ""));

const nameLabel = /^\W*(?:full name|(?:patient|member|insured)(?:'s)? name|name of (?:the )?(?:patient|member|insured)|name(?=\s*[:\-]))\s*[:\-]?\s*(.+)$/i;

function labelledName(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const value = nameLabel.exec(line.trim())?.[1].split(/\s{3,}/)[0];
    const name = value ? cleanPersonName(value) : "";
    if (/^[A-Za-z][A-Za-z .'-]{2,60}$/.test(name)) {
      return name === name.toUpperCase() ? name.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : name;
    }
  }
  return "";
}

/** The insurer is only taken from a line that starts by naming it, as card headings mention insurers too. */
function labelledInsurer(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const value = /^\W*(?:Name of )?(?:Insurance Company|Insurer|TPA|INSURANCE COMPANY|INSURER)(?:\s*\/\s*TPA)?(?: Name| NAME)?(?:\s*[:\-]\s*|\s+)(?=[A-Z])(.{3,120})$/.exec(line.trim());
    if (value) return value[1].replace(/\s*\((?:fictional|sample)\)\s*$/i, "").trim();
  }
  return "";
}

/** A number is taken when it is labelled as an ID number, or passes the check digit. */
function labelledNumber(text: string): string {
  const match = /(?:aadhaa?r|\badhaa?r|\buhid\b)[^\n]{0,60}?(?:\n[^\n\d]{0,40})?(?<!\d)([2-9]\d{3}[ -]?\d{4}[ -]?\d{4})(?![ -]?\d)/i.exec(text);
  if (match) return match[1].replace(/\D/g, "");
  const found = findAadhaarNumber([text]);
  return found.checked ? found.number.replace(/\D/g, "") : "";
}

export function patientFromDocuments(documents: ReadDocument[], body: string): PatientDraft {
  const read = documents.map((item) => {
    const text = joinDigits(item.text);
    const identity = isIdName(item.name) || looksLikeAadhaar(text);
    const card = item.card ?? (identity ? parseAadhaarText(text) : undefined);
    return { ...item, text, identity, card };
  }).sort((a, b) => Number(b.identity) - Number(a.identity));
  const message = joinDigits(body);
  const first = (values: Array<string | undefined>): string => values.find(Boolean) ?? "";
  const ids = read.filter((item) => item.identity);

  const fullName = first([
    ...ids.map((item) => labelledName(item.text) || item.card?.fullName),
    ...read.map((item) => labelledName(item.text) || item.fields.patientName),
    labelledName(message),
  ]);
  const uhid = first([
    ...ids.map((item) => (item.card?.uhid || findAadhaarNumber([item.text]).number).replace(/\D/g, "")),
    ...read.map((item) => labelledNumber(item.text)),
    labelledNumber(message),
  ]);
  const fields: Record<string, string> = {};
  for (const key of ["policyNumber", "insurerName", "sumInsured", "memberId"]) {
    // Policy details come from the policy papers, not the ID card.
    const value = first(read.filter((item) => !item.identity).map((item) => key === "insurerName" ? labelledInsurer(item.text) : item.fields[key]));
    if (value) fields[key] = value.slice(0, 200);
  }
  return {
    fullName: fullName.slice(0, 120),
    uhid: uhid.length === 12 ? uhid : "",
    dateOfBirth: first(ids.map((item) => item.card?.dateOfBirth)),
    gender: (ids.find((item) => item.card?.gender)?.card?.gender ?? "") as PatientDraft["gender"],
    address: first(ids.map((item) => item.card?.address)).slice(0, 500),
    fields,
  };
}
