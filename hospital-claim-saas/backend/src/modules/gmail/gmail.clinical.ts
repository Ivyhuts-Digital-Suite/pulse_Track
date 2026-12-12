/**
 * What the Clinical Team sees in the Mailbox: mail with the hospital, and insurer queries about medical matters.
 * Patient documents, claim submissions, decisions, denials and payments are the insurance desk's.
 */
import type { EmailRecord } from "../../repositories/email.repository";
import { classifyInsurerReply, newestText } from "./gmail.matching";

const medical = /diagnos|clinical|doctor|physician|treat(?:ment|ing)|surg(?:ery|ical|eon)|symptom|prognosis|prescription|discharge summary|medical (?:record|report|history|certificate|paper|detail|note|justification|necessity|opinion)|investigation report|(?:lab|laboratory|pathology|radiology|scan) report|x-?ray|\bmri\b|\bct scan\b|case (?:sheet|paper)|indoor (?:case )?paper/i;

export function isClinicalMail(email: Pick<EmailRecord, "senderType" | "direction" | "subject" | "body" | "attachments">): boolean {
  if (email.senderType === "HOSPITAL") return true;
  if (email.senderType !== "INSURER" || email.direction !== "INBOUND") return false;
  if (classifyInsurerReply(email.subject, email.body) !== "QUERY") return false;
  const names = email.attachments.map((item) => item.name.replace(/[_.]+/g, " "));
  return medical.test([email.subject, newestText(email.body), ...names].join("\n"));
}
