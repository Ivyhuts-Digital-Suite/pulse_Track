/** Recognises a patient's government ID card, however the document has been labelled. */
import type { FileKind } from "./journey.types";

const idName = /aadhaa?r|(?:^|[^a-z])adhaa?r|\bpan\b|passport|voter|identity/i;
const idCardWording = /government of india|unique identification|\buidai\b|आधार/i;

export function isIdCard(file: { kind: FileKind; originalName: string; rawText?: string }, uhid: string): boolean {
  if (file.kind === "GOV_ID") return true;
  // A capitalised "Adhar" run onto a name counts; "Gangadhar" does not.
  const name = file.originalName.replace(/[_.-]+/g, " ").replace(/([a-z])(Adhaa?r)/g, "$1 $2");
  if (idName.test(name)) return true;
  // Text already read from the file: the patient's full number beside an ID card's wording.
  const digits = uhid.replace(/\D/g, "");
  const text = file.rawText ?? "";
  return digits.length === 12 && idCardWording.test(text) && text.replace(/(?<=\d)[ -](?=\d)/g, "").includes(digits);
}
