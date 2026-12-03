import { query, type Queryable } from "../config/db";
import type { InsurerDecision, StageNumber } from "../modules/journeys/journey.types";
import { compact, newId } from "./shared";

export type SenderType = "PATIENT" | "HOSPITAL" | "INSURER" | "UNKNOWN";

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
}

export interface EmailContact {
  _id: string;
  kind: "HOSPITAL" | "INSURER";
  name: string;
  email: string;
}

const columns = `id AS "_id", hospital_id AS "hospitalId", gmail_id AS "gmailId", thread_id AS "threadId",
  rfc_message_id AS "rfcMessageId", direction, sender_type AS "senderType", journey_id AS "journeyId", stage,
  from_address AS "fromAddress", to_address AS "toAddress", subject, body, suggestion, attachments, sent_at AS "sentAt"`;

/** Returns null when the message has already been stored. */
export async function insertEmail(email: Omit<EmailRecord, "_id">, client?: Queryable): Promise<EmailRecord | null> {
  const [row] = await query<EmailRecord>(
    `INSERT INTO email_messages (id, hospital_id, gmail_id, thread_id, rfc_message_id, direction, sender_type, journey_id,
       stage, from_address, to_address, subject, body, suggestion, attachments, sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (hospital_id, gmail_id) DO NOTHING RETURNING ${columns}`,
    [
      newId(), email.hospitalId, email.gmailId, email.threadId, email.rfcMessageId ?? null, email.direction,
      email.senderType, email.journeyId ?? null, email.stage ?? null, email.fromAddress, email.toAddress,
      email.subject, email.body, email.suggestion ?? null, JSON.stringify(email.attachments), email.sentAt,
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

export async function listUnmatchedEmails(hospitalId: string): Promise<EmailRecord[]> {
  const rows = await query<EmailRecord>(
    `SELECT ${columns} FROM email_messages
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
  client: Queryable,
): Promise<void> {
  await query(
    "UPDATE email_messages SET journey_id = $2, stage = $3, sender_type = $4, suggestion = $5 WHERE id = $1",
    [id, journeyId, stage, sender.senderType, sender.suggestion ?? null],
    client,
  );
}

/** Changes whenever mail is stored, filed or dismissed, so that open screens know to reload. */
export async function mailRevision(hospitalId: string): Promise<string> {
  const [row] = await query<{ revision: string }>(
    `SELECT concat_ws(':', count(*), count(journey_id), count(*) FILTER (WHERE dismissed)) AS revision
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
