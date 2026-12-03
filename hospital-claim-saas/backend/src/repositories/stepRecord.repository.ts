import { query, type Queryable } from "../config/db";
import type { StepRecordStatus } from "../services/journeySteps";

export interface StepRecord {
  stepKey: string;
  documentId: string | null;
  fields: Record<string, string>;
  rawText: string;
  source: "OPERATOR" | "EMAIL";
  status: StepRecordStatus;
  savedBy: string;
  savedAt: Date;
}

const columns = `step_key AS "stepKey", document_id AS "documentId", fields, raw_text AS "rawText",
  source, status, saved_by AS "savedBy", saved_at AS "savedAt"`;

export async function findStepRecord(claimId: string, stepKey: string, client?: Queryable): Promise<StepRecord | null> {
  const rows = await query<StepRecord>(
    `SELECT ${columns} FROM claim_step_records WHERE claim_id = $1 AND step_key = $2`,
    [claimId, stepKey],
    client,
  );
  return rows[0] ?? null;
}

export async function upsertStepRecord(claimId: string, record: Omit<StepRecord, "savedAt">, client: Queryable): Promise<StepRecord> {
  const rows = await query<StepRecord>(
    `INSERT INTO claim_step_records (claim_id, step_key, document_id, fields, raw_text, source, status, saved_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (claim_id, step_key) DO UPDATE SET
       document_id = EXCLUDED.document_id, fields = EXCLUDED.fields, raw_text = EXCLUDED.raw_text,
       source = EXCLUDED.source, status = EXCLUDED.status, saved_by = EXCLUDED.saved_by, saved_at = now()
     RETURNING ${columns}`,
    [claimId, record.stepKey, record.documentId, JSON.stringify(record.fields), record.rawText, record.source, record.status, record.savedBy],
    client,
  );
  return rows[0];
}

export async function deleteStepRecord(claimId: string, stepKey: string, client: Queryable): Promise<void> {
  await query("DELETE FROM claim_step_records WHERE claim_id = $1 AND step_key = $2", [claimId, stepKey], client);
}

export async function listStepStatuses(claimIds: string[]): Promise<Map<string, Array<{ stepKey: string; status: StepRecordStatus }>>> {
  const result = new Map<string, Array<{ stepKey: string; status: StepRecordStatus }>>();
  if (claimIds.length === 0) return result;
  const rows = await query<{ claimId: string; stepKey: string; status: StepRecordStatus }>(
    `SELECT claim_id AS "claimId", step_key AS "stepKey", status FROM claim_step_records WHERE claim_id = ANY($1)`,
    [claimIds],
  );
  for (const { claimId, stepKey, status } of rows) {
    result.set(claimId, [...(result.get(claimId) ?? []), { stepKey, status }]);
  }
  return result;
}
