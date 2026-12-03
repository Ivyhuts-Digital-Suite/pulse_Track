/** Reads the hospital mailbox and files each relevant message on the right patient journey. */
import path from "path";
import { transaction, type Queryable } from "../../config/db";
import { env } from "../../config/env";
import { listTenantClaims } from "../../repositories/claim.repository";
import {
  assignEmail,
  findEmail,
  findGmailState,
  insertEmail,
  knownGmailIds,
  listContacts,
  listJourneyThreads,
  listUnmatchedEmails,
  saveGmailState,
  type EmailAttachment,
  type EmailRecord,
  type SenderType,
} from "../../repositories/email.repository";
import { findJourney, insertFile, listFiles, listJourneys, saveJourneyData, type JourneyRecord } from "../../repositories/journey.repository";
import { listTenantPatients } from "../../repositories/patient.repository";
import { isDriveConfigured } from "../drive/drive.client";
import { discardFromDrive, storeInDrive } from "../drive/drive.storage";
import { ensureJourneys, patientEmailOf } from "../journeys/journey.service";
import { deriveJourney, insurerState } from "../journeys/journey.state";
import type { StageNumber } from "../journeys/journey.types";
import { mailGateway, type MailGateway, type MailMessage } from "./gmail.client";
import {
  addressOf,
  approvedAmountFrom,
  attachmentKind,
  attachmentMimeType,
  classifyInsurerReply,
  contentMatchesType,
  hospitalDetails,
  matchJourney,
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
const maximumAttachments = 10;
const refilesPerRun = 5;

// Inbox mail carrying a document, whoever sent it.
const newSenderQuery = "in:inbox -from:me has:attachment newer_than:7d -category:promotions -category:social " +
  "{filename:pdf filename:jpg filename:jpeg filename:png filename:webp filename:gif}";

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

interface DownloadedAttachment extends EmailAttachment {
  content: Buffer | null;
  /** Too large to copy: listed on the journey so the operator knows to fetch it from Gmail. */
  oversize?: boolean;
}

async function download(gateway: MailGateway, message: MailMessage): Promise<DownloadedAttachment[]> {
  const results: DownloadedAttachment[] = [];
  for (const attachment of message.attachments.slice(0, maximumAttachments)) {
    const name = path.basename(attachment.name).slice(0, 255) || "attachment";
    const mimeType = attachmentMimeType(name, attachment.mimeType);
    const base = { name, mimeType: mimeType ?? attachment.mimeType, size: attachment.size };
    // Tiny images are signature logos.
    if (mimeType?.startsWith("image/") && attachment.size < 4096) continue;
    if (!mimeType) {
      results.push({ ...base, skipped: "Unsupported file type", content: null });
    } else if (attachment.size > maximumAttachmentSize) {
      results.push({ ...base, skipped: "Larger than 4 MB. Open it in Gmail.", content: null, oversize: true });
    } else {
      const content = await gateway.attachment(message.id, attachment.attachmentId);
      results.push(contentMatchesType(content, mimeType)
        ? { ...base, size: content.length, content }
        : { ...base, skipped: "The file does not match its type", content: null });
    }
  }
  return results;
}

const summaries = (attachments: DownloadedAttachment[]): EmailAttachment[] =>
  attachments.map(({ content: _content, oversize: _oversize, ...rest }) => rest);

/** Adds the files to the journey and updates what the message tells us. The journey must be locked. */
async function applyToJourney(
  journey: JourneyRecord,
  email: Pick<EmailRecord, "_id" | "senderType" | "stage" | "subject" | "body" | "sentAt" | "suggestion">,
  attachments: DownloadedAttachment[],
  client: Queryable,
  /** Collects what was put in Drive, to be cleared away if the message cannot be saved. */
  uploaded: string[],
): Promise<void> {
  const stage = email.stage as StageNumber;
  const existing = await listFiles([journey._id], client);
  let added = 0;
  for (const attachment of attachments) {
    // Unsupported and mislabelled files are only noted on the email itself.
    if (!attachment.content && !attachment.oversize) continue;
    // The same file is often attached again further down a thread.
    if (existing.some((file) => file.stage === stage && file.originalName === attachment.name && file.size === attachment.size)) continue;
    const copy = attachment.content && isDriveConfigured()
      ? await storeInDrive({ folder: journey.tag, name: attachment.name, mimeType: attachment.mimeType, content: attachment.content })
      : undefined;
    if (copy) uploaded.push(copy.id);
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
        amount: approvedAmountFrom(email.body),
        excerpt: newestText(email.body).slice(0, 600),
      };
    }
  }
  await saveJourneyData(journey._id, data, client);
}

/** A transaction that also removes its Drive copies if it fails, so a retry does not leave duplicates. */
async function filing<Result>(work: (client: Parameters<Parameters<typeof transaction>[0]>[0], uploaded: string[]) => Promise<Result>): Promise<Result> {
  const uploaded: string[] = [];
  try {
    return await transaction((client) => work(client, uploaded));
  } catch (error) {
    await discardFromDrive(uploaded);
    throw error;
  }
}

type Outcome = "matched" | "unmatched" | "ignored";

async function processMessage(hospitalId: string, gateway: MailGateway, message: MailMessage, context: Context, forced?: { journeyId: string }): Promise<Outcome> {
  const outbound = addressOf(message.from) === gateway.userEmail.toLowerCase();
  const counterparty = outbound ? message.to.split(",")[0] : message.from;
  let sender = senderType(counterparty, context);
  if (sender === "UNKNOWN") sender = context.threadTypes.get(message.threadId) ?? "UNKNOWN";
  const journeyId = forced?.journeyId ?? (outbound
    // Our own messages are only filed when they belong to a thread already on a journey.
    ? context.threads.get(message.threadId) ?? null
    : matchJourney({ threadId: message.threadId, from: message.from, subject: message.subject, body: message.body, attachmentNames: message.attachments.map((item) => item.name) }, sender, context));
  // Mail from a new sender is only kept when it carries a document. It waits for an operator to assign it.
  const newDocument = sender === "UNKNOWN" && env.GMAIL_READ_NEW_SENDERS !== "false" &&
    message.attachments.some((item) => attachmentMimeType(item.name, item.mimeType));
  if (!journeyId && (outbound || (sender === "UNKNOWN" && !newDocument))) return "ignored";

  const record = {
    hospitalId,
    gmailId: message.id,
    threadId: message.threadId,
    rfcMessageId: message.rfcMessageId,
    direction: outbound ? "OUTBOUND" as const : "INBOUND" as const,
    senderType: sender,
    journeyId: journeyId ?? undefined,
    stage: journeyId ? stageForSender(sender) : undefined,
    fromAddress: addressOf(message.from),
    toAddress: addressOf(message.to.split(",")[0] ?? ""),
    subject: message.subject.slice(0, 500),
    body: message.body,
    suggestion: !outbound && sender === "INSURER" ? classifyInsurerReply(message.subject, message.body) ?? undefined : undefined,
    sentAt: message.sentAt,
  };

  if (!journeyId) {
    await insertEmail({ ...record, attachments: message.attachments.map(({ name, mimeType, size }) => ({ name, mimeType, size })) });
    return "unmatched";
  }

  const attachments = outbound ? [] : await download(gateway, message);
  await filing(async (client, uploaded) => {
    const journey = await findJourney(journeyId, hospitalId, { client, lock: true });
    if (!journey) return;
    const stored = await insertEmail({
      ...record,
      attachments: outbound ? message.attachments.map(({ name, mimeType, size }) => ({ name, mimeType, size })) : summaries(attachments),
    }, client);
    if (stored && !outbound) await applyToJourney(journey, stored, attachments, client, uploaded);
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
  // Oldest first, so that a later reply has the last word.
  for (const message of messages.sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())) {
    try {
      result[await processMessage(hospitalId, gateway, message, context, forced)] += 1;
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

/** Files waiting mail whose sender has since become known, for example a patient registered after writing in. */
async function refileUnmatched(hospitalId: string, context: Context): Promise<number> {
  let filed = 0;
  for (const email of await listUnmatchedEmails(hospitalId)) {
    if (filed >= refilesPerRun) break;
    if (email.direction !== "INBOUND") continue;
    const sender = senderType(email.fromAddress, context);
    if (sender === "UNKNOWN") continue;
    const journeyId = matchJourney({ threadId: email.threadId, from: email.fromAddress, subject: email.subject, body: email.body, attachmentNames: email.attachments.map((item) => item.name) }, sender, context);
    if (!journeyId) continue;
    try {
      if (await assignUnmatched(hospitalId, email._id, journeyId, stageForSender(sender), sender) === "assigned") filed += 1;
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
  return processIds(hospitalId, gateway, ids, context, { journeyId });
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

/** Files a message that could not be matched automatically on the journey the operator chose. */
export async function assignUnmatched(
  hospitalId: string,
  emailId: string,
  journeyId: string,
  stage: StageNumber,
  /** Set when the sender is now recognised. An operator's choice keeps the stored type. */
  recognised?: SenderType,
): Promise<"assigned" | "missing"> {
  const existing = await findEmail(emailId, hospitalId);
  if (!existing || existing.journeyId) return "missing";
  const gateway = mailGateway();
  const message = await gateway.message(existing.gmailId);
  const attachments = await download(gateway, message);
  return filing(async (client, uploaded) => {
    const journey = await findJourney(journeyId, hospitalId, { client, lock: true });
    const email = await findEmail(emailId, hospitalId, client);
    if (!journey || !email || email.journeyId) return "missing";
    const senderType = recognised ?? (email.senderType !== "UNKNOWN" ? email.senderType : stage === 1 ? "PATIENT" : stage === 2 ? "HOSPITAL" : "INSURER");
    const suggestion = senderType === "INSURER" ? classifyInsurerReply(email.subject, email.body) ?? undefined : undefined;
    await assignEmail(emailId, journeyId, stage, { senderType, suggestion }, client);
    await applyToJourney(journey, { ...email, stage, senderType, suggestion }, attachments, client, uploaded);
    return "assigned";
  });
}
