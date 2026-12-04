/** Pure rules for deciding who sent a message, which patient it belongs to and what it says. */
import type { SenderType } from "../../repositories/email.repository";
import type { FileKind, InsurerDecision, StageNumber } from "../journeys/journey.types";

export function addressOf(value: string): string {
  return (value.match(/<([^<>]+)>/)?.[1] ?? value).trim().toLowerCase();
}

export interface MatchCandidate {
  journeyId: string;
  tag: string;
  closed: boolean;
  patientName: string;
  uhid: string;
  patientEmail?: string;
  /** Other addresses the patient has written from. */
  otherEmails?: string[];
  policyNumber?: string;
  requestedTo?: string;
  submittedTo?: string;
  awaitingInsurer: boolean;
  /** The claim has gone to the insurer, whatever came of it. */
  insurerActive?: boolean;
  /** The stage the journey is waiting on. */
  stage?: StageNumber;
}

export interface MatchContext {
  threads: Map<string, string>;
  candidates: MatchCandidate[];
  hospitalAddresses: Set<string>;
  insurerAddresses: Set<string>;
}

const ownsAddress = (item: MatchCandidate, address: string): boolean =>
  item.patientEmail === address || (item.otherEmails ?? []).includes(address);

export function senderType(from: string, context: MatchContext): SenderType {
  const address = addressOf(from);
  if (context.candidates.some((item) => ownsAddress(item, address))) return "PATIENT";
  if (context.insurerAddresses.has(address) || context.candidates.some((item) => item.submittedTo === address)) return "INSURER";
  if (context.hospitalAddresses.has(address) || context.candidates.some((item) => item.requestedTo === address)) return "HOSPITAL";
  return "UNKNOWN";
}

const squash = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "");

function only(candidates: MatchCandidate[]): string | null {
  return candidates.length === 1 ? candidates[0].journeyId : null;
}

export interface MailText {
  threadId: string;
  from: string;
  subject: string;
  body: string;
  attachmentNames: string[];
}

/** Where a message goes. Without a journey it waits for a person, with the reason when there is one. */
export interface Placement {
  journeyId: string | null;
  /** Filed only because the sender had one active patient. Its documents are checked once read. */
  provisional?: boolean;
  hold?: string;
}

const spaced = (value: string): string => ` ${value.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
const nameOf = (value: string): string => value.toLowerCase().replace(/[^a-z]+/g, " ").trim();
const patientKey = (item: MatchCandidate): string => item.uhid.length === 12 ? item.uhid : nameOf(item.patientName);

/** The registered patients a text names, by 12-digit ID number, policy number or full name. */
function namedIn(text: string, candidates: MatchCandidate[]): MatchCandidate[] {
  const flat = squash(text);
  const digits = text.replace(/(?<=\d)[ -](?=\d)/g, "");
  const words = spaced(text);
  return candidates.filter((item) => {
    if (item.uhid.length === 12 && digits.includes(item.uhid)) return true;
    const policy = squash(item.policyNumber ?? "");
    if (policy.length >= 5 && flat.includes(policy)) return true;
    const name = nameOf(item.patientName);
    // A single word could be anyone, so only full names count.
    return name.includes(" ") && words.includes(` ${name} `);
  });
}

const nameLabel = /(?:patient(?:'s)?\s*name|name\s+of\s+(?:the\s+)?(?:patient|insured|member|beneficiary)|(?:insured|member|beneficiary)(?:'s)?\s+name)\s*[:\-]\s*([A-Za-z][A-Za-z.' ]{2,60})/gi;

/** Names a document gives as the patient's, such as "Patient Name: Rahul Sharma". */
function labelledNames(text: string): string[] {
  return [...text.matchAll(nameLabel)].map((match) => match[1].split(/\s{2,}/)[0].trim()).filter((name) => /[a-z]{2}/i.test(name));
}

/** Whether two ways of writing a name are the same person, allowing titles and extra words. */
function sameName(first: string, second: string): boolean {
  const a = nameOf(first).split(" ").filter((word) => word.length > 1);
  const b = nameOf(second).split(" ").filter((word) => word.length > 1);
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length > 0 && shorter.every((word) => longer.includes(word));
}

function related(item: MatchCandidate, address: string, sender: SenderType): boolean {
  return sender === "INSURER" ? item.submittedTo === address : item.requestedTo === address;
}

/**
 * Why a text cannot belong to this journey's patient: it names someone else, by registration or by label.
 * Null when nothing in it points elsewhere.
 */
export function conflictWith(text: string, journeyId: string, context: MatchContext): string | null {
  const own = context.candidates.find((item) => item.journeyId === journeyId);
  if (!own) return "The patient's journey was not found — please attach manually.";
  const others = [...new Map(namedIn(text, context.candidates).filter((item) => patientKey(item) !== patientKey(own)).map((item) => [patientKey(item), item])).values()];
  if (others.length > 0) return `The documents name ${others.map((item) => item.patientName).join(" and ")}, not ${own.patientName} — please attach manually.`;
  const label = labelledNames(text).find((name) => !sameName(name, own.patientName));
  return label ? `The documents name ${label}, not ${own.patientName} — please attach manually.` : null;
}

/**
 * Where a message from a hospital or insurer belongs, judged by what it says. A journey is chosen only when
 * one patient is clearly meant; anything that could mix up patients waits for a person, with the reason.
 * @param onlyActive Whether a sender with a single active patient may have its unmarked mail filed there.
 */
export function placeByContent(text: string, address: string, sender: SenderType, context: MatchContext, onlyActive: boolean): Placement {
  const hold = (reason: string): Placement => ({ journeyId: null, hold: reason });
  const named = namedIn(text, context.candidates);
  const patients = new Set(named.map(patientKey));
  if (patients.size > 1) return hold("The documents name more than one patient — please attach manually.");
  const labels = labelledNames(text);

  if (patients.size === 1) {
    const name = named[0].patientName;
    const other = labels.find((label) => !sameName(label, name));
    if (other) return hold(`The documents name both ${name} and ${other} — please attach manually.`);
    const open = named.filter((item) => !item.closed);
    if (open.length === 0) return hold(`The documents name ${name}, whose claim is closed — please attach manually.`);
    const pick = open.length === 1 ? open[0].journeyId
      : only(open.filter((item) => sender === "INSURER" ? item.awaitingInsurer : related(item, address, sender)));
    return pick ? { journeyId: pick } : hold(`${name} has more than one active claim — please attach manually.`);
  }

  if (!onlyActive) return hold("No patient could be identified from this email — please attach manually.");
  const open = context.candidates.filter((item) => !item.closed);
  const theirs = open.filter((item) => related(item, address, sender));
  // Without patients of its own, a known contact is weighed against every active claim.
  const pool = theirs.length > 0 ? theirs : open.filter((item) => sender !== "INSURER" || item.insurerActive);
  if (pool.length === 0) return hold("No active patient for this sender — please attach manually.");
  if (pool.length > 1) return hold("Multiple active patients for this sender — please attach manually.");
  const other = labels.find((label) => !sameName(label, pool[0].patientName));
  if (other) return hold(`The documents name ${other}, not ${pool[0].patientName} — please attach manually.`);
  return { journeyId: pool[0].journeyId, provisional: true };
}

export const mailText = (message: MailText): string => [message.subject, message.body, ...message.attachmentNames].join("\n");

/** Where a message belongs. Threads, reference tags and patients' own addresses decide first. */
export function placeMessage(message: MailText, sender: SenderType, context: MatchContext, options: { onlyActive: boolean }): Placement {
  const threaded = context.threads.get(message.threadId);
  if (threaded) return { journeyId: threaded };
  // A tag or a name alone is not trusted from an address the hospital does not know.
  if (sender === "UNKNOWN") return { journeyId: null };

  const tags = new Set((message.subject.match(/\bPT-[0-9A-F]{8}\b/gi) ?? []).map((tag) => tag.toUpperCase()));
  const tagged = context.candidates.filter((item) => tags.has(item.tag));
  if (tagged.length === 1) {
    // A patient may only post to their own journey.
    return { journeyId: sender === "PATIENT" && !ownsAddress(tagged[0], addressOf(message.from)) ? null : tagged[0].journeyId };
  }

  const open = context.candidates.filter((item) => !item.closed);
  if (sender === "PATIENT") return { journeyId: only(open.filter((item) => ownsAddress(item, addressOf(message.from)))) };
  return placeByContent(mailText(message), addressOf(message.from), sender, context, options.onlyActive && message.attachmentNames.length > 0);
}

/** The stage a message is filed on: an insurer's goes where its claim now is, whether decided, paid or settled. */
export function stageFor(sender: SenderType, candidate: MatchCandidate | undefined): StageNumber {
  if (sender === "INSURER" && (candidate?.stage === 4 || candidate?.stage === 6)) return candidate.stage;
  return stageForSender(sender);
}

export function stageForSender(sender: SenderType): StageNumber {
  if (sender === "PATIENT") return 1;
  if (sender === "HOSPITAL") return 2;
  return 3;
}

export function attachmentKind(stage: StageNumber, fileName: string, subject: string): FileKind {
  if (stage === 3) return "INSURER_LETTER";
  if (stage === 4) return "PAYMENT_ADVICE";
  if (stage === 5) return "DENIAL_LETTER";
  if (stage === 6) return "OTHER";
  const rules: Array<[FileKind, RegExp]> = stage === 1
    ? [
        ["POLICY_CARD", /polic|insur|health ?card|e-?card|tpa/i],
        ["GOV_ID", /aadhaa?r|(?:^|[^a-z])adhaa?r|\bpan\b|passport|voter|licen[cs]e|\bid\b|identity/i],
      ]
    : [
        ["ITEMIZED_BILL", /bill|invoice|itemi[sz]ed|estimate/i],
        ["CLINICAL_NOTES", /clinical|\bnotes?\b|discharge|summary|prescription|history/i],
        ["DIAGNOSIS_REPORT", /diagnos|report|\blab\b|scan|x-?ray|mri|\bct\b|patholog|radiolog/i],
      ];
  // "Aadhar" and "Adhar" are common spellings. A lone "adhar" inside a name such as "Gangadhar" is not one,
  // so it has to start a word, including a capitalised one run onto a name.
  const name = fileName.replace(/[_.]+/g, " ").replace(/([a-z])(Adhaa?r)/g, "$1 $2");
  for (const text of [name, stage === 1 ? "" : subject]) {
    const found = rules.find(([, pattern]) => pattern.test(text));
    if (found) return found[0];
  }
  return stage === 1 ? "PERSONAL_DOC" : "OTHER";
}

/** Removes the quoted earlier messages, so that old wording is not read as the new reply. */
export function newestText(body: string): string {
  const lines = body.split(/\r?\n/);
  const end = lines.findIndex((line) =>
    /^\s*On .{5,200}wrote:\s*$/.test(line) || /^-{2,}\s*(original|forwarded) message/i.test(line) || /^\s*From:\s.+@/.test(line) || /^_{10,}/.test(line));
  return (end < 0 ? lines : lines.slice(0, end)).filter((line) => !/^\s*>/.test(line)).join("\n").trim();
}

/** A suggestion only. An operator confirms the decision. */
export function classifyInsurerReply(subject: string, body: string): InsurerDecision | null {
  const read = (value: string): InsurerDecision | null => {
    const text = value.replace(/\s+/g, " ").toLowerCase();
    if (/partial(?:ly)?[ -](?:approv|settl|reject|disallow|sanction|authori)/.test(text) || /partial (?:approval|rejection|denial)/.test(text)) return "PARTIAL";
    if (/\b(?:rejected|denied|repudiated|declined|not approved|not payable|inadmissible|rejection|repudiation)\b/.test(text) && !/\bnot (?:been )?(?:rejected|denied)\b/.test(text)) return "REJECTED";
    if (/\bquer(?:y|ies)\b|\b(?:additional|further|missing) (?:documents?|information|details)\b|\b(?:kindly|please) (?:submit|provide|share|send|furnish)\b|\bdocuments? (?:are |is )?(?:required|pending|awaited)\b/.test(text)) return "QUERY";
    if (/\bnot yet approved\b|\bunder (?:process|review)\b|\bawait(?:ing|s) approval\b/.test(text)) return null;
    if (/\b(?:approved|sanctioned|authori[sz]ed|settled)\b|\bapproval (?:has been |is )?granted\b/.test(text)) return "APPROVED";
    return null;
  };
  return read(newestText(body)) ?? read(subject.replace(/^(?:\s*(?:re|fwd?):)+/i, ""));
}

export function amountAfter(label: RegExp, text: string): number | undefined {
  const match = new RegExp(`(?:${label.source})\\s*(?:is|of)?\\s*[:\\-=]?\\s*(?:rs\\.?|inr|₹)?\\s*([0-9][0-9,]*(?:\\.\\d{1,2})?)`, "i").exec(text);
  const value = match ? Number(match[1].replace(/,/g, "")) : NaN;
  return Number.isFinite(value) ? value : undefined;
}

export function approvedAmountFrom(body: string): number | undefined {
  return amountAfter(/(?:approved|sanctioned|authori[sz]ed) amount|amount (?:approved|sanctioned|authori[sz]ed)/, newestText(body));
}

export function hospitalDetails(body: string): { diagnosis?: string; amount?: number } {
  const text = newestText(body);
  const diagnosis = text.match(/^\s*(?:final |provisional )?diagnosis\s*[:\-=]\s*(.{3,200})$/im)?.[1].trim();
  const amount = amountAfter(/(?:total |final |net )?(?:bill|invoice) amount|grand total|total bill/, text);
  return { ...(diagnosis ? { diagnosis } : {}), ...(amount !== undefined ? { amount } : {}) };
}

export const maximumAttachmentSize = 4 * 1024 * 1024;
/** Photos up to this size are made smaller so that they can be kept. */
export const maximumPhotoSize = 25 * 1024 * 1024;
export const maximumAttachments = 10;

export const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const typesByExtension: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  bmp: "image/bmp", heic: "image/heic", heif: "image/heif", docx: docxType,
};

const resizable = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

/** Mail clients often label attachments loosely, so the file extension is trusted for the supported types. */
export function attachmentMimeType(name: string, declared: string): string | null {
  const supported = new Set(Object.values(typesByExtension));
  if (supported.has(declared)) return declared;
  return typesByExtension[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

export const canShrink = (mimeType: string, size: number): boolean => resizable.has(mimeType) && size <= maximumPhotoSize;

/** Why an attachment will not be copied from the mailbox, if it will not. */
export function skippedReason(attachment: { name: string; mimeType: string; size: number }, position: number): string | undefined {
  if (position >= maximumAttachments) return `Not processed: only the first ${maximumAttachments} attachments are copied. Open it in Gmail.`;
  const mimeType = attachmentMimeType(attachment.name, attachment.mimeType);
  if (!mimeType) return "Unsupported file type. Open it in Gmail.";
  if (attachment.size > maximumAttachmentSize && !canShrink(mimeType, attachment.size)) return "Larger than 4 MB. Open it in Gmail.";
  return undefined;
}

/** Calendar entries, signatures and logos, which are not documents anyone sent on purpose. */
export function isIncidental(attachment: { name: string; mimeType: string; size: number }): boolean {
  if (/\.(ics|vcf|p7s|asc|pgp)$/i.test(attachment.name) || /^winmail\.dat$/i.test(attachment.name)) return true;
  return Boolean(attachmentMimeType(attachment.name, attachment.mimeType)?.startsWith("image/")) && attachment.size < 4096;
}

export function contentMatchesType(content: Buffer, mimeType: string): boolean {
  const start = content.subarray(0, 12).toString("latin1");
  switch (mimeType) {
    case "application/pdf": return start.startsWith("%PDF");
    case "image/jpeg": return content[0] === 0xff && content[1] === 0xd8;
    case "image/png": return start.startsWith("\x89PNG");
    case "image/gif": return start.startsWith("GIF8");
    case "image/webp": return start.startsWith("RIFF") && start.slice(8, 12) === "WEBP";
    case "image/bmp": return start.startsWith("BM");
    case "image/heic":
    case "image/heif": return start.slice(4, 8) === "ftyp" && /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1)/.test(start.slice(8, 12));
    case docxType: return start.startsWith("PK\x03\x04");
    default: return false;
  }
}
