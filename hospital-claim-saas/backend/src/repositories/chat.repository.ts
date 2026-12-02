import { query } from "../config/db";
import { newId, userSummaries, type UserSummary } from "./shared";

interface ChatMessageRecord {
  _id: string;
  hospitalId: string;
  caseId: string;
  senderId: string;
  body: string;
  readReceipts: string[];
  createdAt: Date;
  updatedAt: Date;
}

const columns = `id AS "_id", hospital_id AS "hospitalId", case_id AS "caseId", sender_id AS "senderId",
  body, read_receipts AS "readReceipts", created_at AS "createdAt", updated_at AS "updatedAt"`;

export async function listMessages(hospitalId: string, caseId: string) {
  const messages = await query<ChatMessageRecord>(
    `SELECT ${columns} FROM chat_messages WHERE hospital_id = $1 AND case_id = $2 ORDER BY created_at`,
    [hospitalId, caseId],
  );
  const users = await userSummaries(messages.flatMap((message) => [message.senderId, ...message.readReceipts]));
  return messages.map((message) => ({
    ...message,
    senderId: users.get(message.senderId) ?? null,
    readReceipts: message.readReceipts
      .map((id) => users.get(id))
      .filter((user): user is UserSummary => Boolean(user)),
  }));
}

export async function insertMessage(hospitalId: string, caseId: string, senderId: string, body: string) {
  const [row] = await query<ChatMessageRecord>(
    `INSERT INTO chat_messages (id, hospital_id, case_id, sender_id, body, read_receipts)
     VALUES ($1, $2, $3, $4, $5, ARRAY[$4::text]) RETURNING ${columns}`,
    [newId(), hospitalId, caseId, senderId, body],
  );
  return row;
}

export async function markRead(hospitalId: string, caseId: string, userId: string): Promise<void> {
  await query(
    `UPDATE chat_messages SET read_receipts = array_append(read_receipts, $3::text), updated_at = now()
     WHERE hospital_id = $1 AND case_id = $2 AND sender_id <> $3::text AND NOT ($3::text = ANY(read_receipts))`,
    [hospitalId, caseId, userId],
  );
}

export async function countUnreadByCase(
  hospitalId: string,
  caseIds: string[],
  userId: string,
): Promise<Map<string, number>> {
  if (caseIds.length === 0) return new Map();
  const rows = await query<{ caseId: string; count: number }>(
    `SELECT case_id AS "caseId", count(*)::int AS "count" FROM chat_messages
     WHERE hospital_id = $1 AND case_id = ANY($2) AND sender_id <> $3::text AND NOT ($3::text = ANY(read_receipts))
     GROUP BY case_id`,
    [hospitalId, caseIds, userId],
  );
  return new Map(rows.map((row) => [row.caseId, row.count]));
}
