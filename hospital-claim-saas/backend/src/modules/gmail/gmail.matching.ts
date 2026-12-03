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

/** Returns a journey only when exactly one fits. Anything uncertain is left for an operator to assign. */
export function matchJourney(
  message: { threadId: string; from: string; subject: string; body: string; attachmentNames: string[] },
  sender: SenderType,
  context: MatchContext,
): string | null {
  const threaded = context.threads.get(message.threadId);
  if (threaded) return threaded;
  // A tag or a name alone is not trusted from an address the hospital does not know.
  if (sender === "UNKNOWN") return null;

  const text = [message.subject, message.body, ...message.attachmentNames].join("\n");
  const tags = new Set((message.subject.match(/\bPT-[0-9A-F]{8}\b/gi) ?? []).map((tag) => tag.toUpperCase()));
  const tagged = context.candidates.filter((item) => tags.has(item.tag));
  if (tagged.length === 1) {
    // A patient may only post to their own journey.
    return sender === "PATIENT" && !ownsAddress(tagged[0], addressOf(message.from)) ? null : tagged[0].journeyId;
  }

  const open = context.candidates.filter((item) => !item.closed);
  if (sender === "PATIENT") return only(open.filter((item) => ownsAddress(item, addressOf(message.from))));

  const flat = squash(text);
  const byPolicy = open.filter((item) => squash(item.policyNumber ?? "").length >= 5 && flat.includes(squash(item.policyNumber!)));
  if (sender === "INSURER") {
    return only(byPolicy.filter((item) => item.awaitingInsurer)) ?? only(byPolicy);
  }

  const digits = text.replace(/(?<=\d)[ -](?=\d)/g, "");
  const byId = open.filter((item) => item.uhid.length === 12 && digits.includes(item.uhid));
  if (byId.length > 0) return only(byId);
  if (byPolicy.length > 0) return only(byPolicy);
  const words = ` ${text.toLowerCase().replace(/[^a-z]+/g, " ")} `;
  return only(open.filter((item) => {
    const name = item.patientName.toLowerCase().replace(/[^a-z]+/g, " ").trim();
    return name.includes(" ") && words.includes(` ${name} `);
  }));
}

export function stageForSender(sender: SenderType): StageNumber {
  if (sender === "PATIENT") return 1;
  if (sender === "HOSPITAL") return 2;
  return 3;
}

export function attachmentKind(stage: StageNumber, fileName: string, subject: string): FileKind {
  if (stage === 3) return "INSURER_LETTER";
  const rules: Array<[FileKind, RegExp]> = stage === 1
    ? [
        ["POLICY_CARD", /polic|insur|health ?card|e-?card|tpa/i],
        ["GOV_ID", /aadh?aar|\bpan\b|passport|voter|licen[cs]e|\bid\b|identity/i],
      ]
    : [
        ["ITEMIZED_BILL", /bill|invoice|itemi[sz]ed|estimate/i],
        ["CLINICAL_NOTES", /clinical|\bnotes?\b|discharge|summary|prescription|history/i],
        ["DIAGNOSIS_REPORT", /diagnos|report|\blab\b|scan|x-?ray|mri|\bct\b|patholog|radiolog/i],
      ];
  const name = fileName.replace(/[_.]+/g, " ");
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

const typesByExtension: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
};

/** Mail clients often label attachments loosely, so the file extension is trusted for the supported types. */
export function attachmentMimeType(name: string, declared: string): string | null {
  const supported = new Set(Object.values(typesByExtension));
  if (supported.has(declared)) return declared;
  return typesByExtension[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

export function contentMatchesType(content: Buffer, mimeType: string): boolean {
  const start = content.subarray(0, 12).toString("latin1");
  switch (mimeType) {
    case "application/pdf": return start.startsWith("%PDF");
    case "image/jpeg": return content[0] === 0xff && content[1] === 0xd8;
    case "image/png": return start.startsWith("\x89PNG");
    case "image/gif": return start.startsWith("GIF8");
    case "image/webp": return start.startsWith("RIFF") && start.slice(8, 12) === "WEBP";
    default: return false;
  }
}
