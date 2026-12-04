import { groupFields, type FieldKind, type StepGroup } from "../../data/stageFields";
import { findAadhaarNumber, parseAadhaarText } from "./aadhaar";

/** Labels that introduce each field, most specific first. */
const fieldLabels: Record<string, string[]> = {
  patientName: [
    "name of (?:the )?(?:patient|insured|member|beneficiary|policy ?holder|subscriber|proposer)",
    "(?:patient|insured|member|beneficiary|policy ?holder|subscriber|proposer)(?:'s)? name",
    "full name",
    "name",
  ],
  policyNumber: ["policy\\s*(?:number|no\\b\\.?|#|id)"],
  insurerName: ["(?:name of )?(?:insurance company|insurer(?: ?/ ?tpa)?|tpa)(?: name)?"],
  memberId: ["member(?:ship)?\\s*(?:id|no\\b\\.?|number)", "uhid(?:\\s*no\\b\\.?)?", "tpa\\s*(?:card\\s*)?(?:id|no\\b\\.?)", "card\\s*(?:id|no\\b\\.?|number)"],
  sumInsured: ["sum\\s*(?:insured|assured)", "coverage\\s*(?:amount|limit)", "base\\s*(?:cover|sum\\s*insured)(?:\\s*amount)?"],
  preAuthRef: ["pre[\\s-]*auth(?:ori[sz]ation)?\\s*(?:reference|ref\\b\\.?|approval|request)?\\s*(?:number|no\\b\\.?|id|#)", "(?:claim|authori[sz]ation|al|ccn)\\s*(?:reference\\s*)?(?:number|no\\b\\.?|id)", "reference\\s*(?:number|no\\b\\.?)", "ref\\b\\.?\\s*no\\b\\.?"],
  amount: ["(?:total )?(?:approved|authori[sz]ed|sanctioned) amount", "amount (?:approved|authori[sz]ed|sanctioned|requested)", "requested amount", "estimated (?:cost|amount|expenses?)"],
  decisionStatus: ["(?:decision|approval|pre[\\s-]*auth(?:ori[sz]ation)?|claim|request)\\s*status", "decision", "status"],
  queryRemarks: ["(?:query\\s*/\\s*)?remarks?", "reason(?: for (?:query|denial|rejection))?", "comments?", "query(?: details?)?"],
  approvalDate: ["(?:date of (?:approval|authori[sz]ation|decision))", "(?:approval|authori[sz]ation|decision|sanction) date", "approved on"],
  billNumber: ["(?:hospital |final )?(?:bill|invoice)\\s*(?:number|no\\b\\.?|#)"],
  finalBillAmount: ["(?:final|total|net)\\s*(?:hospital )?(?:bill|invoice)\\s*(?:amount|value)?", "(?:bill|invoice) amount", "grand total"],
  patientShare: ["patient(?:'s)?\\s*(?:payable(?: share| amount)?|share|to pay|liability)", "(?:co[\\s-]?pay(?:ment)?|amount payable by (?:the )?patient)"],
  dischargeDate: ["date of discharge", "discharge date", "d\\.?o\\.?d\\b\\.?"],
  diagnosis: ["(?:final |provisional )?diagnosis(?:\\s*/\\s*procedure)?", "(?:name of )?(?:procedure|surgery)(?: performed)?"],
  utr: ["utr\\s*(?:number|no\\b\\.?|ref(?:erence)?(?: no\\b\\.?)?)?", "(?:transaction|payment|neft|rtgs|imps)\\s*(?:reference|ref\\b\\.?|id)\\s*(?:number|no\\b\\.?)?"],
  settledAmount: ["(?:net )?(?:settled|settlement|paid|payment|transferred|remitted) amount", "amount (?:settled|paid|transferred|remitted)", "net payable"],
  deductions: ["(?:total )?deductions?(?:\\s*/\\s*tds)?(?: amount)?", "tds(?: amount| deducted)?", "disallowed(?: amount)?"],
  settlementDate: ["(?:settlement|payment|transaction|value) date", "date of (?:settlement|payment)"],
  notes: ["(?:deficiency|clearance)(?:\\s*/\\s*clearance)?\\s*(?:notes?|details?|remarks?)?", "remarks?", "(?:documents?|information) required"],
};

// A value ends where the next label on the same line begins.
const anyLabel = new RegExp(`(?:^|\\s)(?:${[...new Set(Object.values(fieldLabels).flat())].filter((label) => label !== "name" && label !== "status" && label !== "decision").join("|")}|date)\\s*[:\\-=]`, "i");

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function isoDate(day: number, month: number, year: number): string {
  const value = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2100 || value.getUTCMonth() !== month - 1 || value.getUTCDate() !== day) return "";
  return value.toISOString().slice(0, 10);
}

export function parseDate(value: string): string {
  const iso = value.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return isoDate(Number(iso[3]), Number(iso[2]), Number(iso[1]));
  const numeric = value.match(/\b(\d{1,2})\s?[\/.-]\s?(\d{1,2})\s?[\/.-]\s?(\d{4}|\d{2})\b/);
  if (numeric) return isoDate(Number(numeric[1]), Number(numeric[2]), Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3]));
  const named = value.match(/\b(\d{1,2})(?:st|nd|rd|th)?[\s\-]*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[\s,\-]*(\d{4})\b/i);
  return named ? isoDate(Number(named[1]), months.indexOf(named[2].toLowerCase()) + 1, Number(named[3])) : "";
}

export function parseAmount(value: string): string {
  // A rupee sign in a font the PDF does not embed comes through as a box, a question mark or a stray letter.
  const match = value.match(/^\W{0,3}(?:(?:rs|inr)\b\.?|₹|[■□▪▫�?]|[A-Za-z](?=\s?\d{1,3}(?:,\d{2,3})+\b))?\s*:?\s*([0-9][0-9,]*(?:\.\d{1,2})?)(?!\s*[\/-]\s*\d{1,2}[\/-])/i);
  return match ? match[1].replace(/,/g, "") : "";
}

function parseValue(kind: FieldKind, value: string): string {
  const text = value.replace(/[|~_]+/g, " ").replace(/\s+/g, " ").replace(/^[\s:\-=.]+|[\s:\-=]+$/g, "").trim();
  if (!text) return "";
  switch (kind) {
    case "amount": return parseAmount(text);
    case "date": return parseDate(text);
    case "reference": return text.match(/^[A-Za-z0-9][A-Za-z0-9\/\-_.]{2,}/)?.[0].replace(/[.\-\/]+$/, "").match(/.*\d.*/)?.[0] ?? "";
    case "id": {
      const aadhaar = findAadhaarNumber([text]).number;
      return aadhaar || (text.match(/^[A-Za-z0-9][A-Za-z0-9\/\-_.]{2,}/)?.[0].match(/.*\d.*/)?.[0] ?? "");
    }
    case "name": {
      const name = text.match(/^[A-Za-z][A-Za-z .']{2,60}/)?.[0].trim() ?? "";
      return name.length >= 3 ? name : "";
    }
    case "decision": return decisionFrom(text);
    default: return /[A-Za-z]{3}/.test(text) ? text.slice(0, 500) : "";
  }
}

function decisionFrom(text: string): string {
  if (/\b(?:not approved|denied|rejected|repudiated|declined)\b/i.test(text)) return "Denied";
  if (/\bquer(?:y|ied)\b|additional (?:information|documents?)/i.test(text)) return "Query Raised";
  if (/\b(?:pending|awaited|under (?:process|review))\b/i.test(text)) return "Pending";
  if (/\b(?:approved|sanctioned|authori[sz]ed)\b/i.test(text)) return "Approved";
  return "";
}

/** Only unambiguous statements count when a letter has no status line. */
function decisionFromBody(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  if (/\b(?:has been|is|stands) (?:denied|rejected|repudiated|declined|not approved)\b/i.test(flat)) return "Denied";
  if (/\bquery (?:has been |is )?raised\b/i.test(flat)) return "Query Raised";
  if (/\b(?:has been|is|stands) (?:approved|sanctioned|authori[sz]ed)\b/i.test(flat)) return "Approved";
  return "";
}

function findLabelled(lines: string[], key: string, kind: FieldKind): string {
  for (const label of fieldLabels[key] ?? []) {
    // A bare word such as "Name" or "Status" must start the line and be followed by a separator.
    const bare = label === "name" || label === "status" || label === "decision" || label === "remarks?";
    // Free-text labels also occur in ordinary sentences, so they need a separator or their own line.
    const ending = bare
      ? "\\s*[:\\-=]"
      : kind === "textarea"
        ? "(?![A-Za-z])\\s*(?:\\([^)]*\\))?\\s*(?:[:\\-=]|$)"
        : "(?![A-Za-z])\\s*(?:\\([^)]*\\))?\\s*[:\\-=]?";
    // Insurer names also appear in card headings, so that label has to start its line.
    const pattern = new RegExp(`${bare || key === "insurerName" ? "^\\W*" : "(?:^|\\b)"}(?:${label})${ending}`, "i");
    for (let index = 0; index < lines.length; index += 1) {
      const match = pattern.exec(lines[index]);
      if (!match) continue;
      let rest = lines[index].slice(match.index + match[0].length);
      const next = anyLabel.exec(rest);
      if (next) rest = rest.slice(0, next.index);
      // The value may sit on the line below its label.
      if (!rest.replace(/[\s:\-=.]/g, "")) {
        const below = lines[index + 1] ?? "";
        rest = anyLabel.test(below) ? "" : below;
      }
      const value = parseValue(kind, rest);
      if (value) return value;
    }
  }
  return "";
}

/** Extracts the details for a step. Fields without a recognizable label are left empty. */
export function extractStageFields(group: StepGroup, text: string): Record<string, string> {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean);
  const result: Record<string, string> = {};
  for (const field of groupFields[group]) result[field.key] = findLabelled(lines, field.key, field.kind);

  // Cards often add a note such as "(fictional)" or "(a unit of …)" after the insurer's name.
  if (result.insurerName) result.insurerName = result.insurerName.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (group === "preauth" && !result.decisionStatus) result.decisionStatus = decisionFromBody(text);
  if (group === "eligibility" && looksLikeAadhaar(text)) {
    const card = parseAadhaarText(text);
    result.patientName = card.fullName || result.patientName;
    result.memberId = card.uhid || result.memberId;
  }
  return result;
}

export function looksLikeAadhaar(text: string): boolean {
  return mentionsAadhaar(text) || /government of india|unique identification|\bUIDAI\b|मेरा/i.test(text);
}

/**
 * Recognises "Aadhaar" and the common spellings "Aadhar" and "Adhar". A lone "adhar" inside a name
 * such as "Gangadhar" is not one, so it has to start a word, including a capitalised one run onto a name.
 */
export function mentionsAadhaar(value: string): boolean {
  return /aadhaa?r|(?:^|[^a-z])adhaa?r/i.test(value) || /[a-z]Adhaa?r/.test(value);
}
