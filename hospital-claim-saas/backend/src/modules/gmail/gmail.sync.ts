/** Reads the hospital mailbox and files each relevant message on the right patient journey. */
import path from "path";
import { transaction, type Queryable } from "../../config/db";
import { env } from "../../config/env";
import { listTenantClaims } from "../../repositories/claim.repository";
import {
  assignEmail,
  claimEmail,
  confirmFiling,
  setAttachmentText,
  setHoldReason,
  unfileEmail,
  findEmail,
  findGmailState,
  insertEmail,
  knownGmailIds,
  listContacts,
  listJourneyThreads,
  listUnmatchedEmails,
  releaseEmail,
  saveGmailState,
  type AiClassification,
  type EmailAttachment,
  type EmailRecord,
  type SenderType,
} from "../../repositories/email.repository";
import { findJourney, insertFile, listFiles, listJourneys, saveJourneyData, type JourneyRecord } from "../../repositories/journey.repository";
import { listTenantPatients } from "../../repositories/patient.repository";
import { approvedAmountFromAi, classifyEmails, decisionFrom, isGeminiConfigured } from "../../services/gemini.service";
import { isDriveConfigured } from "../drive/drive.client";
import { discardFromDrive, storeInDrive } from "../drive/drive.storage";
import { ensureJourneys, patientEmailOf } from "../journeys/journey.service";
import { deriveJourney, insurerState } from "../journeys/journey.state";
import type { StageNumber } from "../journeys/journey.types";
import { mailGateway, type MailGateway, type MailMessage } from "./gmail.client";
import { shrinkPhoto } from "./gmail.photos";
import {
  addressOf,
  approvedAmountFrom,
  attachmentKind,
  attachmentMimeType,
  canShrink,
  isIncidental,
  maximumAttachments,
  skippedReason,
  classifyInsurerReply,
  contentMatchesType,
  hospitalDetails,
  conflictWith,
  mailText,
  placeMessage,
  stageFor,
  maximumAttachmentSize,
  newestText,
  senderType,
  stageForSender,
  type MatchCandidate,
  type MatchContext,
} from "./gmail.matching";

// Kept small so that one run finishes within a serverless request.
const messagesPerRun = 15;
const threadsPerRun = 20;
const refilesPerRun = 5;

// Inbox mail carrying an attachment, whoever sent it. Ones that cannot be copied are still shown.
const newSenderQuery = "in:inbox -from:me has:attachment newer_than:7d -category:promotions -category:social";

interface Context extends MatchContext {
  threadTypes: Map<string, SenderType>;
  addresses: string[];
  /** Threads on journeys that are still in progress, checked for replies from any address. */
  openThreads: string[];
}

async function buildContext(hospitalId: string, ownAddress: string): Promise<Context> {
  const [journeys, claims, patients, contacts, threads] = await Promise.all([
    listJourneys(hospitalId),
    listTenantClaims(hospitalId),
    listTenantPatients(hospitalId),
    listContacts(hospitalId),
    listJourneyThreads(hospitalId),
  ]);
  const files = new Map<string, Awaited<ReturnType<typeof listFiles>>>();
  for (const file of await listFiles(journeys.map((journey) => journey._id))) {
    files.set(file.journeyId, [...(files.get(file.journeyId) ?? []), file]);
  }
  const claimById = new Map(claims.map((claim) => [claim._id, claim]));
  const patientById = new Map(patients.map((patient) => [patient._id, patient]));

  const candidates: MatchCandidate[] = journeys.map((journey) => {
    const claim = journey.claimId ? claimById.get(journey.claimId) : undefined;
    const patient = journey.patientId ? patientById.get(journey.patientId) : undefined;
    const progress = deriveJourney({ hasClaim: Boolean(claim), claimClosed: Boolean(claim?.isClosed), data: journey.data, files: files.get(journey._id) ?? [] });
    return {
      journeyId: journey._id,
      tag: journey.tag,
      closed: progress.closed,
      patientName: claim?.patient.name ?? patient?.fullName ?? "",
      uhid: (claim?.patient.patientId ?? patient?.uhid ?? "").replace(/\D/g, ""),
      patientEmail: patientEmailOf(journey, patient),
      otherEmails: patient?.otherEmails ?? [],
      policyNumber: claim?.policy.policyNumber || journey.data.fields?.["1"]?.policyNumber,
      requestedTo: journey.data.hospital?.requestedTo?.toLowerCase(),
      submittedTo: journey.data.insurer?.submittedTo?.toLowerCase(),
      awaitingInsurer: ["SUBMITTED", "QUERY", "REPLIED"].includes(insurerState(journey.data)),
      insurerActive: insurerState(journey.data) !== "NOT_SUBMITTED",
      stage: progress.currentStage,
    };
  });
  const open = new Set(candidates.filter((item) => !item.closed).map((item) => item.journeyId));
  const addresses = [
    ...contacts.map((contact) => contact.email),
    ...candidates.filter((item) => !item.closed).flatMap((item) => [item.patientEmail, ...(item.otherEmails ?? []), item.requestedTo, item.submittedTo]),
  ].filter((value): value is string => Boolean(value)).map((value) => value.toLowerCase());

  return {
    threads: new Map(threads.map((thread) => [thread.threadId, thread.journeyId])),
    threadTypes: new Map(threads.map((thread) => [thread.threadId, thread.senderType])),
    candidates,
    hospitalAddresses: new Set(contacts.filter((item) => item.kind === "HOSPITAL").map((item) => item.email.toLowerCase())),
    insurerAddresses: new Set(contacts.filter((item) => item.kind === "INSURER").map((item) => item.email.toLowerCase())),
    addresses: [...new Set(addresses)].filter((address) => address !== ownAddress && /^[^\s{}()"]+@[^\s{}()"]+$/.test(address)),
    openThreads: threads.filter((thread) => open.has(thread.journeyId)).map((thread) => thread.threadId),
  };
}

export interface DownloadedAttachment extends EmailAttachment {
  content: Buffer | null;
  /** Too large to copy: listed on the journey so the operator knows to fetch it from Gmail. */
  oversize?: boolean;
}

async function download(gateway: MailGateway, message: MailMessage): Promise<DownloadedAttachment[]> {
  const results: DownloadedAttachment[] = [];
  for (const [position, attachment] of message.attachments.entries()) {
    let name = path.basename(attachment.name).slice(0, 255) || "attachment";
    const mimeType = attachmentMimeType(name, attachment.mimeType);
    const base = { name, mimeType: mimeType ?? attachment.mimeType, size: attachment.size };
    // Tiny images are signature logos.
    if (mimeType?.startsWith("image/") && attachment.size < 4096) continue;
    const reason = skippedReason({ name, mimeType: attachment.mimeType, size: attachment.size }, position);
    if (reason || !mimeType) {
      // A supported file that is only too large is listed on the journey, so that it is not forgotten.
      results.push({ ...base, skipped: reason, content: null, oversize: Boolean(mimeType) && position < maximumAttachments });
      continue;
    }
    let content = await gateway.attachment(message.id, attachment.attachmentId);
    if (!contentMatchesType(content, mimeType)) {
      results.push({ ...base, skipped: "The file does not match its type", content: null });
      continue;
    }
    let storedType = mimeType;
    if (content.length > maximumAttachmentSize) {
      const smaller = canShrink(mimeType, content.length) ? await shrinkPhoto(content, maximumAttachmentSize) : null;
      if (!smaller) {
        results.push({ ...base, skipped: "Larger than 4 MB. Open it in Gmail.", content: null, oversize: true });
        continue;
      }
      content = smaller;
      storedType = "image/jpeg";
      if (mimeType !== storedType) name = `${name.replace(/\.[^.]+$/, "")}.jpg`;
    }
    results.push({ name, mimeType: storedType, size: content.length, content });
  }
  return results;
}

const summaries = (attachments: DownloadedAttachment[]): EmailAttachment[] =>
  attachments.map(({ content: _content, oversize: _oversize, ...rest }) => rest);

/** Drive copies made for a message's attachments before its journey is locked. */
type DriveCopies = Map<DownloadedAttachment, { id: string; link?: string }>;

/** Whether an attachment is new to a stage: the same file is often attached again further down a thread. */
const isNewOn = (files: Array<{ stage: number; originalName: string; size: number }>, stage: number, attachment: DownloadedAttachment): boolean =>
  !files.some((file) => file.stage === stage && file.originalName === attachment.name && file.size === attachment.size);

/**
 * Copies a message's new documents to Google Drive before anything is locked, so that a slow upload never
 * holds the journey while people are working on it. If one upload fails, the copies already made are removed.
 */
async function copyToDrive(hospitalId: string, journeyId: string, stage: number, attachments: DownloadedAttachment[]): Promise<DriveCopies> {
  const copies: DriveCopies = new Map();
  if (!isDriveConfigured() || !attachments.some((attachment) => attachment.content)) return copies;
  const journey = await findJourney(journeyId, hospitalId);
  if (!journey) return copies;
  const existing = await listFiles([journey._id]);
  try {
    for (const attachment of attachments) {
      if (!attachment.content || !isNewOn(existing, stage, attachment)) continue;
      copies.set(attachment, await storeInDrive({ folder: journey.tag, name: attachment.name, mimeType: attachment.mimeType, content: attachment.content }));
    }
  } catch (error) {
    await discardFromDrive([...copies.values()].map((copy) => copy.id));
    throw error;
  }
  return copies;
}

/** Adds the files to the journey and updates what the message tells us. The journey must be locked. */
async function applyToJourney(
  journey: JourneyRecord,
  email: Pick<EmailRecord, "_id" | "senderType" | "stage" | "subject" | "body" | "sentAt" | "suggestion" | "aiClassification">,
  attachments: DownloadedAttachment[],
  client: Queryable,
  /** Drive copies made beforehand. A document without one is kept in the database, never uploaded under the lock. */
  copies: DriveCopies,
  /** Collects the Drive copies that were used. */
  used: Set<string>,
): Promise<void> {
  const stage = email.stage as StageNumber;
  const existing = await listFiles([journey._id], client);
  let added = 0;
  for (const attachment of attachments) {
    // Unsupported and mislabelled files are only noted on the email itself.
    if (!attachment.content && !attachment.oversize) continue;
    if (!isNewOn(existing, stage, attachment)) continue;
    const copy = copies.get(attachment);
    if (copy) used.add(copy.id);
    await insertFile({
      journeyId: journey._id,
      stage,
      kind: attachmentKind(stage, attachment.name, email.subject),
      originalName: attachment.name,
      mimeType: attachment.mimeType,
      size: attachment.size,
      content: copy ? null : attachment.content,
      driveFileId: copy?.id,
      driveLink: copy?.link,
      source: "EMAIL",
      emailMessageId: email._id,
    }, client);
    added += 1;
  }

  const data = structuredClone(journey.data);
  if (email.senderType === "HOSPITAL" && !journey.claimId) {
    const details = hospitalDetails(email.body);
    if (added > 0 || details.diagnosis || details.amount !== undefined) {
      data.draft = { ...data.draft, ...details, detectedAt: email.sentAt.toISOString(), messageId: email._id, subject: email.subject };
    }
  }
  if (email.senderType === "INSURER" && email.suggestion && data.insurer && !data.collection &&
    ["SUBMITTED", "QUERY", "REPLIED"].includes(data.insurer.state)) {
    const previous = data.insurer.suggestion;
    if (!previous || previous.at <= email.sentAt.toISOString()) {
      data.insurer.suggestion = {
        decision: email.suggestion,
        messageId: email._id,
        at: email.sentAt.toISOString(),
        amount: approvedAmountFrom(email.body) ?? approvedAmountFromAi(email.aiClassification),
        excerpt: newestText(email.body).slice(0, 600),
      };
    }
  }
  await saveJourneyData(journey._id, data, client);
}

/**
 * A short transaction that files a message with Drive copies made beforehand. Copies it did not use, and all of
 * them if it fails, are removed, so that a retry does not leave duplicates.
 */
async function filing<Result>(copies: DriveCopies, work: (client: Parameters<Parameters<typeof transaction>[0]>[0], used: Set<string>) => Promise<Result>): Promise<Result> {
  const made = [...copies.values()].map((copy) => copy.id);
  const used = new Set<string>();
  try {
    const result = await transaction((client) => work(client, used));
    const unused = made.filter((id) => !used.has(id));
    if (unused.length) await discardFromDrive(unused);
    return result;
  } catch (error) {
    await discardFromDrive(made);
    throw error;
  }
}

type Outcome = "matched" | "unmatched" | "ignored";

/** Whether we sent the message, and who the other side is. */
function sides(gateway: MailGateway, message: MailMessage, context: Context): { outbound: boolean; sender: SenderType } {
  const outbound = addressOf(message.from) === gateway.userEmail.toLowerCase();
  const counterparty = outbound ? message.to.split(",")[0] : message.from;
  const sender = senderType(counterparty, context);
  return { outbound, sender: sender === "UNKNOWN" ? context.threadTypes.get(message.threadId) ?? "UNKNOWN" : sender };
}

/** Received messages that will be kept, so that only they are sent to Gemini. */
function worthClassifying(gateway: MailGateway, message: MailMessage, context: Context): boolean {
  const { outbound, sender } = sides(gateway, message, context);
  if (outbound) return false;
  return sender !== "UNKNOWN" || (env.GMAIL_READ_NEW_SENDERS !== "false" && message.attachments.some((item) => !isIncidental(item)));
}

async function processMessage(
  hospitalId: string,
  gateway: MailGateway,
  message: MailMessage,
  context: Context,
  forced?: { journeyId: string },
  /** Gemini's reading of the message, made beforehand outside any transaction. */
  classification?: AiClassification,
): Promise<Outcome> {
  const { outbound, sender } = sides(gateway, message, context);
  // A patient's mail waits for a person to look at it, since others may share the address.
  // Mail an operator asked to fetch onto a journey is filed there.
  const held = !outbound && sender === "PATIENT" && !forced;
  const placement = held ? { journeyId: null } : forced ? { journeyId: forced.journeyId } : outbound
    // Our own messages are only filed when they belong to a thread already on a journey.
    ? { journeyId: context.threads.get(message.threadId) ?? null }
    : placeMessage({ threadId: message.threadId, from: message.from, subject: message.subject, body: message.body, attachmentNames: message.attachments.map((item) => item.name) }, sender, context, { onlyActive: true });
  const journeyId = placement.journeyId;
  // Mail from a new sender is only kept when it carries a document. It waits for an operator to assign it.
  // Kept even when none of it can be copied, so that nothing sent to the hospital disappears unnoticed.
  const newDocument = sender === "UNKNOWN" && env.GMAIL_READ_NEW_SENDERS !== "false" &&
    message.attachments.some((item) => !isIncidental(item));
  if (!journeyId && (outbound || (sender === "UNKNOWN" && !newDocument))) return "ignored";

  const record = {
    hospitalId,
    gmailId: message.id,
    threadId: message.threadId,
    rfcMessageId: message.rfcMessageId,
    direction: outbound ? "OUTBOUND" as const : "INBOUND" as const,
    senderType: sender,
    journeyId: journeyId ?? undefined,
    stage: journeyId ? (outbound ? stageForSender(sender) : stageFor(sender, context.candidates.find((item) => item.journeyId === journeyId))) : undefined,
    holdReason: placement.hold,
    matchBasis: placement.provisional ? "ONLY_ACTIVE" as const : undefined,
    fromAddress: addressOf(message.from),
    toAddress: addressOf(message.to.split(",")[0] ?? ""),
    subject: message.subject.slice(0, 500),
    body: message.body,
    // The rules decide first. Gemini only fills in a decision it is sure of.
    suggestion: !outbound && sender === "INSURER" ? classifyInsurerReply(message.subject, message.body) ?? decisionFrom(classification) : undefined,
    sentAt: message.sentAt,
    aiClassification: outbound ? undefined : classification,
  };

  if (!journeyId) {
    // Listed one for one, since a waiting attachment is fetched by its position.
    await insertEmail({
      ...record,
      attachments: message.attachments.map(({ name, mimeType, size }, position) => {
        const skipped = skippedReason({ name, mimeType, size }, position);
        return { name, mimeType: attachmentMimeType(name, mimeType) ?? mimeType, size, ...(skipped ? { skipped } : {}) };
      }),
    });
    return "unmatched";
  }

  const attachments = outbound ? [] : await download(gateway, message);
  const copies = await copyToDrive(hospitalId, journeyId, record.stage ?? 0, attachments);
  await filing(copies, async (client, used) => {
    const journey = await findJourney(journeyId, hospitalId, { client, lock: true });
    if (!journey) return;
    const stored = await insertEmail({
      ...record,
      attachments: outbound ? message.attachments.map(({ name, mimeType, size }) => ({ name, mimeType, size })) : summaries(attachments),
    }, client);
    if (stored && !outbound) await applyToJourney(journey, stored, attachments, client, copies, used);
  });
  context.threads.set(message.threadId, journeyId);
  context.threadTypes.set(message.threadId, sender);
  return "matched";
}

export interface SyncResult {
  matched: number;
  unmatched: number;
  ignored: number;
  failed: number;
  /** Messages still waiting for another run. */
  remaining: number;
}

async function processIds(hospitalId: string, gateway: MailGateway, ids: string[], context: Context, forced?: { journeyId: string }): Promise<SyncResult> {
  const known = await knownGmailIds(hospitalId, ids);
  const fresh = ids.filter((id) => !known.has(id));
  const result: SyncResult = { matched: 0, unmatched: 0, ignored: 0, failed: 0, remaining: Math.max(fresh.length - messagesPerRun, 0) };
  const messages: MailMessage[] = [];
  for (const id of fresh.slice(0, messagesPerRun)) {
    try {
      messages.push(await gateway.message(id));
    } catch (error) {
      console.error("A Gmail message could not be read", error instanceof Error ? error.message : error);
      result.failed += 1;
    }
  }
  // Read by Gemini first, a few at a time and before any transaction, so that a slow answer never holds a lock.
  const classified = isGeminiConfigured()
    ? await classifyEmails(messages.filter((message) => worthClassifying(gateway, message, context)).map((message) => ({
      key: message.id,
      mail: {
        subject: message.subject,
        body: newestText(message.body),
        senderType: sides(gateway, message, context).sender,
        attachmentNames: message.attachments.map((item) => item.name),
      },
    })))
    : new Map<string, AiClassification>();
  // Oldest first, so that a later reply has the last word.
  for (const message of messages.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())) {
    try {
      result[await processMessage(hospitalId, gateway, message, context, forced, classified.get(message.id))] += 1;
    } catch (error) {
      console.error("A Gmail message could not be filed", error instanceof Error ? error.message : error);
      result.failed += 1;
    }
  }
  return result;
}

const running = new Map<string, Promise<SyncResult>>();

/** Callers that arrive while the mailbox is being read share that run. */
export function syncMailbox(hospitalId: string): Promise<SyncResult> {
  let pending = running.get(hospitalId);
  if (!pending) {
    pending = readMailbox(hospitalId).finally(() => running.delete(hospitalId));
    running.set(hospitalId, pending);
  }
  return pending;
}

/** An automatic check, skipped when the mailbox was read moments ago by the server or another screen. */
export async function autoSync(hospitalId: string): Promise<SyncResult | null> {
  const { lastSyncedAt } = await findGmailState(hospitalId);
  const gap = Math.max(env.GMAIL_AUTO_SYNC_SECONDS - 5, 10) * 1000;
  if (lastSyncedAt && Date.now() - lastSyncedAt.getTime() < gap) return null;
  return syncMailbox(hospitalId);
}

/** Files a waiting message unless someone is working on it. */
async function assignIfFree(hospitalId: string, emailId: string, journeyId: string, stage: StageNumber, sender: SenderType): Promise<boolean> {
  if (!await claimEmail(emailId, hospitalId)) return false;
  try {
    return await assignUnmatched(hospitalId, emailId, journeyId, stage, sender) === "assigned";
  } finally {
    await releaseEmail(emailId);
  }
}

/**
 * Files waiting hospital and insurer mail whose sender has since become known. Patients' mail stays for review,
 * except mail a patient was registered from whose documents could not be copied then: it is filed on their journey.
 */
async function refileUnmatched(hospitalId: string, context: Context): Promise<number> {
  let filed = 0;
  const registeredFrom = new Map((await listJourneys(hospitalId)).flatMap((journey) =>
    journey.data.sourceEmailId ? [[journey.data.sourceEmailId, journey._id] as const] : []));
  for (const email of await listUnmatchedEmails(hospitalId)) {
    if (filed >= refilesPerRun) break;
    if (email.direction !== "INBOUND") continue;
    const source = registeredFrom.get(email._id);
    if (source) {
      try {
        if (await assignIfFree(hospitalId, email._id, source, 1, "PATIENT")) filed += 1;
      } catch (error) {
        console.error("The documents of a registered patient's email could not be filed", error instanceof Error ? error.message : error);
      }
      continue;
    }
    const sender = senderType(email.fromAddress, context);
    if (sender === "UNKNOWN" || sender === "PATIENT") continue;
    // Mail that has waited is only filed when it names its patient: the set of active patients may have changed since.
    const placement = placeMessage({ threadId: email.threadId, from: email.fromAddress, subject: email.subject, body: email.body, attachmentNames: email.attachments.map((item) => item.name) }, sender, context, { onlyActive: false });
    const journeyId = placement.journeyId;
    if (!journeyId) {
      const reason = email.holdReason && email.holdReason !== placement.hold && placement.hold?.startsWith("No patient could be identified") ? email.holdReason : placement.hold ?? null;
      if (reason !== (email.holdReason ?? null)) await setHoldReason(email._id, reason);
      continue;
    }
    try {
      if (await assignIfFree(hospitalId, email._id, journeyId, stageFor(sender, context.candidates.find((item) => item.journeyId === journeyId)), sender)) filed += 1;
    } catch (error) {
      console.error("A waiting Gmail message could not be filed", error instanceof Error ? error.message : error);
    }
  }
  return filed;
}

async function readMailbox(hospitalId: string): Promise<SyncResult> {
  const gateway = mailGateway();
  await ensureJourneys(hospitalId);
  const context = await buildContext(hospitalId, gateway.userEmail.toLowerCase());

  const ids: string[] = [];
  for (let start = 0; start < context.addresses.length; start += 20) {
    const senders = context.addresses.slice(start, start + 20).map((address) => `from:${address}`).join(" ");
    ids.push(...await gateway.search(`newer_than:30d {${senders}}`, 100));
  }
  for (const threadId of context.openThreads.slice(0, threadsPerRun)) {
    try {
      ids.push(...await gateway.threadMessageIds(threadId));
    } catch (error) {
      console.error("A Gmail thread could not be read", error instanceof Error ? error.message : error);
    }
  }
  // Searched last, so that mail from known senders is handled first.
  if (env.GMAIL_READ_NEW_SENDERS !== "false") ids.push(...await gateway.search(newSenderQuery, 50));
  const result = await processIds(hospitalId, gateway, [...new Set(ids)], context);
  result.matched += await refileUnmatched(hospitalId, context);
  await saveGmailState(hospitalId, { lastSyncedAt: new Date() });
  await renewWatch(hospitalId, gateway, false).catch((error: unknown) => {
    console.error("Gmail watch renewal failed", error instanceof Error ? error.message : error);
  });
  return result;
}

/** Gmail push notifications lapse after seven days, so they are renewed whenever the mailbox is read. */
export async function renewWatch(hospitalId: string, gateway: MailGateway, force: boolean): Promise<Date | null> {
  if (!env.GMAIL_PUBSUB_TOPIC) return null;
  const state = await findGmailState(hospitalId);
  if (!force && state.watchExpiresAt && state.watchExpiresAt.getTime() - Date.now() > 48 * 60 * 60 * 1000) return state.watchExpiresAt;
  const { expiresAt } = await gateway.watch(env.GMAIL_PUBSUB_TOPIC);
  await saveGmailState(hospitalId, { watchExpiresAt: expiresAt });
  return expiresAt;
}

/** Searches the hospital mailbox for documents the patient sent from their own address. */
export async function fetchPatientMail(hospitalId: string, journeyId: string, address: string): Promise<SyncResult> {
  const gateway = mailGateway();
  const context = await buildContext(hospitalId, gateway.userEmail.toLowerCase());
  const candidate = context.candidates.find((item) => item.journeyId === journeyId);
  if (candidate) candidate.patientEmail = address;
  const ids = await gateway.search(`from:${address} has:attachment newer_than:180d`, 30);
  const result = await processIds(hospitalId, gateway, ids, context, { journeyId });
  // Their messages already waiting for review are brought onto this journey too.
  const waiting = (await listUnmatchedEmails(hospitalId))
    .filter((email) => email.direction === "INBOUND" && email.fromAddress === address && email.attachments.length > 0);
  for (const email of waiting.slice(0, refilesPerRun)) {
    if (await assignIfFree(hospitalId, email._id, journeyId, 1, "PATIENT")) result.matched += 1;
  }
  result.remaining += Math.max(waiting.length - refilesPerRun, 0);
  return result;
}

/** One attachment of a waiting message, so that the patient's details can be read from it. */
export async function unmatchedAttachment(hospitalId: string, emailId: string, index: number): Promise<{ mimeType: string; content: Buffer } | null> {
  const email = await findEmail(emailId, hospitalId);
  if (!email || email.journeyId) return null;
  const gateway = mailGateway();
  const message = await gateway.message(email.gmailId);
  const attachment = message.attachments[index];
  if (!attachment) return null;
  const [file] = await download(gateway, { ...message, attachments: [attachment] });
  return file?.content ? { mimeType: file.mimeType, content: file.content } : null;
}

/**
 * Checks what was read from the documents of a message filed only because its sender had one active patient.
 * When they point to someone else, the message and its documents go back to wait for a person, with the reason.
 */
export async function recheckFiling(hospitalId: string, emailId: string, text: string): Promise<{ status: "confirmed" | "returned" | "unchanged"; reason?: string }> {
  const email = await findEmail(emailId, hospitalId);
  if (!email?.journeyId || !email.provisional) return { status: "unchanged" };
  const context = await buildContext(hospitalId, "");
  const reason = conflictWith([mailText({ ...email, from: email.fromAddress, attachmentNames: email.attachments.map((item) => item.name) }), text].join("\n"), email.journeyId, context);
  if (!reason) {
    await confirmFiling(emailId);
    return { status: "confirmed" };
  }
  await transaction(async (client) => {
    const journey = await findJourney(email.journeyId!, hospitalId, { client, lock: true });
    await unfileEmail(emailId, reason, client);
    if (!journey) return;
    // What the message itself suggested goes with it.
    const data = structuredClone(journey.data);
    if (data.draft?.messageId === emailId) delete data.draft;
    if (data.insurer?.suggestion?.messageId === emailId) delete data.insurer.suggestion;
    await saveJourneyData(journey._id, data, client);
  });
  return { status: "returned", reason };
}

/**
 * Files a waiting message from a hospital or insurer once the text read from its documents names exactly one
 * active patient. The text read is kept with the documents, so they are not read twice.
 */
export async function identifyWaiting(hospitalId: string, emailId: string, texts: Array<{ index: number; text: string }>): Promise<{ journeyId?: string; holdReason?: string }> {
  const email = await findEmail(emailId, hospitalId);
  if (!email || email.journeyId || email.direction !== "INBOUND" || (email.senderType !== "HOSPITAL" && email.senderType !== "INSURER")) return {};
  const context = await buildContext(hospitalId, "");
  const text = [mailText({ ...email, from: email.fromAddress, attachmentNames: email.attachments.map((item) => item.name) }), ...texts.map((item) => item.text)].join("\n");
  const placement = placeMessage({ threadId: "", from: email.fromAddress, subject: email.subject, body: text, attachmentNames: email.attachments.map((item) => item.name) }, email.senderType, context, { onlyActive: false });
  if (!placement.journeyId) {
    // A conflict found in the documents is the better reason to show.
    if (placement.hold && !placement.hold.startsWith("No patient could be identified")) await setHoldReason(emailId, placement.hold);
    return { holdReason: placement.hold ?? email.holdReason };
  }
  const stage = stageFor(email.senderType, context.candidates.find((item) => item.journeyId === placement.journeyId));
  if (!await assignIfFree(hospitalId, emailId, placement.journeyId, stage, email.senderType)) return {};
  for (const { index, text: read } of texts) {
    const name = email.attachments[index]?.name;
    if (name && read.trim()) await setAttachmentText(emailId, name, read);
  }
  return { journeyId: placement.journeyId };
}

/** A waiting message's attachments, read from Gmail before anything is changed for it. */
export interface PreparedFiling {
  attachments: DownloadedAttachment[];
}

/** Reads a waiting message's attachments from Gmail. Null when it is no longer waiting. */
export async function prepareFiling(hospitalId: string, emailId: string): Promise<PreparedFiling | null> {
  const existing = await findEmail(emailId, hospitalId);
  if (!existing || existing.journeyId) return null;
  const gateway = mailGateway();
  return { attachments: await download(gateway, await gateway.message(existing.gmailId)) };
}

/** Files a message that could not be matched automatically on the journey the operator chose. */
export async function assignUnmatched(
  hospitalId: string,
  emailId: string,
  journeyId: string,
  stage: StageNumber,
  /** Set when the sender is now recognised. An operator's choice keeps the stored type. */
  recognised?: SenderType,
  /** Attachments already read from Gmail, so that they are not read twice. */
  prepared?: PreparedFiling,
): Promise<"assigned" | "missing"> {
  let attachments = prepared?.attachments;
  if (!attachments) {
    const ready = await prepareFiling(hospitalId, emailId);
    if (!ready) return "missing";
    attachments = ready.attachments;
  }
  const downloaded = attachments;
  const copies = await copyToDrive(hospitalId, journeyId, stage, downloaded);
  return filing(copies, async (client, used) => {
    const journey = await findJourney(journeyId, hospitalId, { client, lock: true });
    const email = await findEmail(emailId, hospitalId, client);
    if (!journey || !email || email.journeyId) return "missing";
    const senderType = recognised ?? (email.senderType !== "UNKNOWN" ? email.senderType : stage === 1 ? "PATIENT" : stage === 2 ? "HOSPITAL" : "INSURER");
    const suggestion = senderType === "INSURER" ? classifyInsurerReply(email.subject, email.body) ?? decisionFrom(email.aiClassification) : undefined;
    await assignEmail(emailId, journeyId, stage, { senderType, suggestion }, summaries(downloaded), client);
    await applyToJourney(journey, { ...email, stage, senderType, suggestion }, downloaded, client, copies, used);
    return "assigned";
  });
}
