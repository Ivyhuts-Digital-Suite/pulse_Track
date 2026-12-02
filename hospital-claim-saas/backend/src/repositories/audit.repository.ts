import { query, type Queryable } from "../config/db";
import { compact, newId, userSummaries } from "./shared";

interface AuditRecord {
  _id: string;
  hospitalId: string;
  caseId: string;
  actorId: string;
  action: string;
  details?: Record<string, unknown>;
  createdAt: Date;
}

export async function insertAuditLog(
  entry: Omit<AuditRecord, "_id" | "createdAt">,
  client?: Queryable,
): Promise<void> {
  await query(
    `INSERT INTO audit_logs (id, hospital_id, case_id, actor_id, action, details) VALUES ($1, $2, $3, $4, $5, $6)`,
    [newId(), entry.hospitalId, entry.caseId, entry.actorId, entry.action, entry.details ? JSON.stringify(entry.details) : null],
    client,
  );
}

export async function listAuditLogs(hospitalId: string, caseId: string) {
  const events = await query<AuditRecord>(
    `SELECT id AS "_id", hospital_id AS "hospitalId", case_id AS "caseId", actor_id AS "actorId",
       action, details, created_at AS "createdAt"
     FROM audit_logs WHERE hospital_id = $1 AND case_id = $2 ORDER BY created_at DESC`,
    [hospitalId, caseId],
  );
  const users = await userSummaries(events.map((event) => event.actorId));
  return events.map((event) => compact({ ...event, actorId: users.get(event.actorId) ?? null }));
}
