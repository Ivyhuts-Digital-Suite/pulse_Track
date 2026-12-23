import { query, type Queryable } from "../config/db";
import type { InsurerDecision, StageNumber } from "../modules/journeys/journey.types";
import { compact, newId } from "./shared";

export type SenderType = "PATIENT" | "HOSPITAL" | "INSURER" | "UNKNOWN";

export type AiCategory = "approval" | "query" | "denial" | "settlement" | "claim_request" | "unrelated";

/** What Gemini read a received email as. A hint only: the rules and an operator decide. */
export interface AiClassification {
  category: AiCategory;
  confidence: "high" | "medium" | "low";
  extracted?: { claimNumber?: string; approvedAmount?: number; referenceNumber?: string; utrNumber?: string };
  model: string;
  at: string;
}

export interface EmailAttachment {
  name: string;
  mimeType: string;
  size: number;
  /** Why the file was not copied from the mailbox. */
  skipped?: string;
}

export interface EmailRecord {
  _id: string;
  hospitalId: string;
  gmailId: string;
  threadId: string;
  rfcMessageId?: string;
  direction: "INBOUND" | "OUTBOUND";
  senderType: SenderType;
  journeyId?: string;
  stage?: StageNumber;
  fromAddress: string;
  toAddress: string;
  subject: string;
  body: string;
  suggestion?: InsurerDecision;
  attachments: EmailAttachment[];
  sentAt: Date;
  /** On waiting messages: someone is registering or filing it right now. */
  registering?: boolean;
  /** On waiting messages: why it was not filed by itself. */
  holdReason?: string;
  /** Filed only because the sender had a single active patient; its documents have not been checked yet. */
  provisional?: boolean;
  matchBasis?: "ONLY_ACTIVE";
  aiClassification?: AiClassification;
}

export interface EmailContact {
  _id: string;
  kind: "HOSPITAL" | "INSURER";
  name: string;
  email: string;
}

const columns = `id AS "_id", hospital_id AS "hospitalId", gmail_id AS "gmailId", thread_id AS "threadId",
  rfc_message_id AS "rfcMessageId", direction, sender_type AS "senderType", journey_id AS "journeyId", stage,
  from_address AS "fromAddress", to_address AS "toAddress", subject, body, suggestion, attachments, sent_at AS "sentAt",
  hold_reason AS "holdReason", COALESCE(match_basis = 'ONLY_ACTIVE', false) AS provisional,
  ai_classification AS "aiClassification"`;

// A claim left behind by a request that died lapses, so the message can be worked on again.
const claimed = "COALESCE(claimed_at > now() - interval '3 minutes', false)";

/** Marks a waiting message as being worked on. False when it is not waiting or already marked. */
export async function claimEmail(id: string, hospitalId: string): Promise<boolean> {
  const rows = await query(
    `UPDATE email_messages SET claimed_at = now()
     WHERE id = $1 AND hospital_id = $2 AND journey_id IS NULL AND NOT dismissed AND NOT ${claimed} RETURNING id`,
    [id, hospitalId],
  );
  return rows.length > 0;
}

export async function releaseEmail(id: string): Promise<void> {
  await query("UPDATE email_messages SET claimed_at = NULL WHERE id = $1", [id]);
}

export async function emailState(id: string, hospitalId: string): Promise<{ filed: boolean; dismissed: boolean } | null> {
  const [row] = await query<{ filed: boolean; dismissed: boolean }>(
    "SELECT journey_id IS NOT NULL AS filed, dismissed FROM email_messages WHERE id = $1 AND hospital_id = $2",
    [id, hospitalId],
  );
  return row ?? null;
}

/** Returns null when the message has already been stored. */
export async function insertEmail(email: Omit<EmailRecord, "_id" | "provisional">, client?: Queryable): Promise<EmailRecord | null> {
  const [row] = await query<EmailRecord>(
    `INSERT INTO email_messages (id, hospital_id, gmail_id, thread_id, rfc_message_id, direction, sender_type, journey_id,
       stage, from_address, to_address, subject, body, suggestion, attachments, sent_at, hold_reason, match_basis,
       ai_classification)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
     ON CONFLICT (hospital_id, gmail_id) DO NOTHING RETURNING ${columns}`,
    [
      newId(), email.hospitalId, email.gmailId, email.threadId, email.rfcMessageId ?? null, email.direction,
      email.senderType, email.journeyId ?? null, email.stage ?? null, email.fromAddress, email.toAddress,
      email.subject, email.body, email.suggestion ?? null, JSON.stringify(email.attachments), email.sentAt,
      email.journeyId ? null : email.holdReason ?? null, email.journeyId ? email.matchBasis ?? null : null,
      email.aiClassification ? JSON.stringify(email.aiClassification) : null,
    ],
    client,
  );
  return row ? compact(row) : null;
}

export async function listJourneyEmails(journeyId: string): Promise<EmailRecord[]> {
  const rows = await query<EmailRecord>(
    `SELECT ${columns} FROM email_messages WHERE journey_id = $1 ORDER BY sent_at, created_at`,
    [journeyId],
  );
  return rows.map(compact);
}

export async function findEmail(id: string, hospitalId: string, client?: Queryable): Promise<EmailRecord | null> {
  const [row] = await query<EmailRecord>(
    `SELECT ${columns} FROM email_messages WHERE id = $1 AND hospital_id = $2`,
    [id, hospitalId],
    client,
  );
  return row ? compact(row) : null;
}

export interface MailboxRecord extends EmailRecord {
  dismissed: boolean;
  journeyClaimId?: string;
  journeyPatientId?: string;
  /** Stored since this person last looked at this tab of the Mailbox. */
  unseen: boolean;
  /** When someone first opened it in the Mailbox, for received mail. */
  reviewedAt?: Date;
}

// A blanked message kept only so that it is not read again has nothing to show.
const notBlank = "AND NOT (dismissed AND from_address = '' AND to_address = '' AND subject = '')";
// The Clinical Team's part of the mail, before the finer check of isClinicalMail.
const clinicalPart = "AND (sender_type = 'HOSPITAL' OR (sender_type = 'INSURER' AND direction = 'INBOUND'))";
/**
 * Since when a tab's mail counts as new for one person ($2 is the user). Someone who has not looked at a tab yet
 * sees the last week of it as new, the same span the mailbox check reads, rather than nothing.
 */
const seenSince = (column: "received_seen_at" | "sent_seen_at") =>
  `COALESCE((SELECT ${column} FROM mailbox_views WHERE user_id = $2), now() - interval '7 days')`;

/** The latest stored mail in one direction, with the claim and patient of the journey it is filed on. */
export async function listMailbox(hospitalId: string, userId: string, direction: EmailRecord["direction"], clinicalOnly = false): Promise<MailboxRecord[]> {
  // Narrowed before the limit, so that other mail does not push clinical mail out of the list.
  const rows = await query<MailboxRecord & { createdAt?: Date }>(
    `SELECT m.*, journeys.claim_id AS "journeyClaimId", journeys.patient_id AS "journeyPatientId",
       (NOT m.dismissed AND m."createdAt" > ${seenSince(direction === "INBOUND" ? "received_seen_at" : "sent_seen_at")}) AS unseen
     FROM (SELECT ${columns}, dismissed, reviewed_at AS "reviewedAt", created_at AS "createdAt" FROM email_messages
           WHERE hospital_id = $1 AND direction = $3 ${notBlank} ${clinicalOnly ? clinicalPart : ""} ORDER BY sent_at DESC LIMIT 200) m
     LEFT JOIN journeys ON journeys.id = m."journeyId"
     ORDER BY m."sentAt" DESC`,
    [hospitalId, userId, direction],
  );
  return rows.map(({ createdAt: _createdAt, ...row }) => compact(row));
}

/** Mail this person has not seen in either tab of the Mailbox, received mail that was dismissed aside. */
export async function unseenMail(hospitalId: string, userId: string, clinicalOnly: boolean): Promise<Array<Pick<EmailRecord, "senderType" | "direction" | "subject" | "body" | "attachments">>> {
  return query(
    `SELECT sender_type AS "senderType", direction, subject, body, attachments FROM email_messages
     WHERE hospital_id = $1 ${notBlank} ${clinicalOnly ? clinicalPart : ""}
       AND ((direction = 'INBOUND' AND NOT dismissed AND created_at > ${seenSince("received_seen_at")})
         OR (direction = 'OUTBOUND' AND created_at > ${seenSince("sent_seen_at")}))
     ORDER BY created_at DESC LIMIT 1000`,
    [hospitalId, userId],
  );
}

/** Opening a received email in the Mailbox marks it reviewed, once. False when there is no such email. */
export async function markEmailReviewed(id: string, hospitalId: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE email_messages SET reviewed_at = COALESCE(reviewed_at, now())
     WHERE id = $1 AND hospital_id = $2 AND direction = 'INBOUND' RETURNING id`,
    [id, hospitalId],
  );
  return rows.length > 0;
}

/** Looking at a tab of the Mailbox counts its mail as seen; without a direction, both tabs. */
export async function markMailboxSeen(userId: string, direction?: EmailRecord["direction"]): Promise<void> {
  const tab = direction ?? "BOTH";
  await query(
    `INSERT INTO mailbox_views (user_id, seen_at, received_seen_at, sent_seen_at)
     VALUES ($1, now(), CASE WHEN $2::text <> 'OUTBOUND' THEN now() END, CASE WHEN $2::text <> 'INBOUND' THEN now() END)
     ON CONFLICT (user_id) DO UPDATE SET seen_at = now(),
       received_seen_at = COALESCE(EXCLUDED.received_seen_at, mailbox_views.received_seen_at),
       sent_seen_at = COALESCE(EXCLUDED.sent_seen_at, mailbox_views.sent_seen_at)`,
    [userId, tab],
  );
}

export async function listUnmatchedEmails(hospitalId: string): Promise<EmailRecord[]> {
  const rows = await query<EmailRecord>(
    `SELECT ${columns}, ${claimed} AS registering FROM email_messages
     WHERE hospital_id = $1 AND journey_id IS NULL AND NOT dismissed ORDER BY sent_at DESC LIMIT 100`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function assignEmail(
  id: string,
  journeyId: string,
  stage: StageNumber,
  sender: { senderType: SenderType; suggestion?: InsurerDecision },
  /** What became of each attachment, including why any was not copied. */
  attachments: EmailAttachment[],
  client: Queryable,
  matchBasis?: "ONLY_ACTIVE",
): Promise<void> {
  await query(
    `UPDATE email_messages SET journey_id = $2, stage = $3, sender_type = $4, suggestion = $5, attachments = $6,
       hold_reason = NULL, match_basis = $7 WHERE id = $1`,
    [id, journeyId, stage, sender.senderType, sender.suggestion ?? null, JSON.stringify(attachments), matchBasis ?? null],
    client,
  );
}

export async function setHoldReason(id: string, reason: string | null): Promise<void> {
  await query("UPDATE email_messages SET hold_reason = $2 WHERE id = $1 AND journey_id IS NULL", [id, reason]);
}

/** The documents of a provisionally filed message were checked and belong where they are. */
export async function confirmFiling(id: string): Promise<void> {
  await query("UPDATE email_messages SET match_basis = NULL WHERE id = $1", [id]);
}

/** Takes a filed message and its documents back off the journey, to wait for a person. */
export async function unfileEmail(id: string, reason: string, client: Queryable): Promise<void> {
  await query("UPDATE journey_files SET removed_at = now(), verified = false WHERE email_message_id = $1 AND removed_at IS NULL", [id], client);
  await query("UPDATE email_messages SET journey_id = NULL, stage = NULL, match_basis = NULL, hold_reason = $2 WHERE id = $1", [id, reason], client);
}

/** Keeps text already read from an attachment with the document it became. */
export async function setAttachmentText(emailId: string, name: string, text: string): Promise<void> {
  await query(
    "UPDATE journey_files SET raw_text = $3 WHERE email_message_id = $1 AND original_name = $2 AND removed_at IS NULL AND raw_text = ''",
    [emailId, name, text.slice(0, 30000)],
  );
}

/** Changes whenever mail is stored, filed or dismissed, so that open screens know to reload. */
export async function mailRevision(hospitalId: string): Promise<string> {
  const [row] = await query<{ revision: string }>(
    `SELECT concat_ws(':', count(*), count(journey_id), count(*) FILTER (WHERE dismissed), count(claimed_at)) AS revision
     FROM email_messages WHERE hospital_id = $1`,
    [hospitalId],
  );
  return row.revision;
}

export async function dismissEmail(id: string, hospitalId: string): Promise<boolean> {
  const rows = await query(
    "UPDATE email_messages SET dismissed = true WHERE id = $1 AND hospital_id = $2 AND journey_id IS NULL RETURNING id",
    [id, hospitalId],
  );
  return rows.length > 0;
}

export async function knownGmailIds(hospitalId: string, gmailIds: string[]): Promise<Set<string>> {
  if (gmailIds.length === 0) return new Set();
  const rows = await query<{ id: string }>(
    "SELECT gmail_id AS id FROM email_messages WHERE hospital_id = $1 AND gmail_id = ANY($2)",
    [hospitalId, gmailIds],
  );
  return new Set(rows.map((row) => row.id));
}

/** Threads already linked to a journey, most recently active first, with who each one was started with. */
export async function listJourneyThreads(
  hospitalId: string,
): Promise<Array<{ threadId: string; journeyId: string; senderType: SenderType }>> {
  return query(
    `SELECT thread_id AS "threadId", journey_id AS "journeyId",
       (array_agg(sender_type ORDER BY sent_at))[1] AS "senderType"
     FROM email_messages WHERE hospital_id = $1 AND journey_id IS NOT NULL
     GROUP BY thread_id, journey_id ORDER BY max(sent_at) DESC`,
    [hospitalId],
  );
}

export async function listContacts(hospitalId: string): Promise<EmailContact[]> {
  return query(
    `SELECT id AS "_id", kind, name, email FROM email_contacts WHERE hospital_id = $1 ORDER BY kind, name`,
    [hospitalId],
  );
}

export async function replaceContacts(
  hospitalId: string,
  contacts: Array<Omit<EmailContact, "_id">>,
  client: Queryable,
): Promise<void> {
  await query("DELETE FROM email_contacts WHERE hospital_id = $1", [hospitalId], client);
  for (const contact of contacts) {
    await query(
      `INSERT INTO email_contacts (id, hospital_id, kind, name, email) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (hospital_id, kind, email) DO NOTHING`,
      [newId(), hospitalId, contact.kind, contact.name, contact.email],
      client,
    );
  }
}

export interface GmailState {
  lastSyncedAt?: Date;
  watchExpiresAt?: Date;
}

export async function findGmailState(hospitalId: string): Promise<GmailState> {
  const [row] = await query<GmailState>(
    `SELECT last_synced_at AS "lastSyncedAt", watch_expires_at AS "watchExpiresAt" FROM gmail_state WHERE hospital_id = $1`,
    [hospitalId],
  );
  return row ? compact(row) : {};
}

export async function saveGmailState(hospitalId: string, state: GmailState): Promise<void> {
  await query(
    `INSERT INTO gmail_state (hospital_id, last_synced_at, watch_expires_at) VALUES ($1, $2, $3)
     ON CONFLICT (hospital_id) DO UPDATE SET
       last_synced_at = COALESCE(EXCLUDED.last_synced_at, gmail_state.last_synced_at),
       watch_expires_at = COALESCE(EXCLUDED.watch_expires_at, gmail_state.watch_expires_at)`,
    [hospitalId, state.lastSyncedAt ?? null, state.watchExpiresAt ?? null],
  );
}
