import { query, type Queryable } from "../config/db";
import { WorkflowStage } from "../types/workflow.types";
import { compact, newId } from "./shared";

export interface ClaimDocumentRecord {
  _id: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  size: number;
  docType: string;
  journeyStep?: string;
  /** Absent on documents stored before sources were tracked; those were uploaded by staff. */
  source?: "OPERATOR" | "EMAIL";
  stage: WorkflowStage;
  uploadedBy: string;
  uploadedAt: Date | string;
}

export interface ClaimRecord {
  _id: string;
  hospitalId: string;
  createdBy: string;
  patientRecordId?: string;
  patient: {
    name: string;
    patientId?: string;
    dateOfBirth?: string;
    address?: string;
    phone?: string;
    age?: number;
    gender?: string;
  };
  encounter: {
    admissionDate: string;
    diagnosis?: string;
    estimatedAmount?: number;
    wardDepartment?: string;
  };
  policy: {
    insurer?: string;
    tpa?: string;
    policyNumber?: string;
    memberId?: string;
  };
  stage: WorkflowStage;
  stageHistory: Array<{ stage: WorkflowStage; completedAt: Date | string }>;
  stageData: {
    register?: Record<string, unknown>;
    assessVerify?: { diagnosis?: string; treatmentPlan?: string; eligibilityVerified?: boolean };
    preAuthorize?: { diagnosis?: string; preAuthStatus?: string; preAuthRefNumber?: string };
    treatMonitor?: { diagnosis?: string; clinicalNotes?: string; enhancementRequested?: boolean };
    discharge?: { diagnosis?: string; dischargeSummary?: string; finalBillAmount?: number; patientPayableShare?: number };
    submitClaim?: { claimedAmount?: number; claimSubmissionRef?: string; insurerQueryNote?: string };
    settleClose?: { settledAmount?: number; settlementRef?: string };
  };
  isClosed: boolean;
  closedAt?: Date;
  documents: ClaimDocumentRecord[];
  statusNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const columns = `id AS "_id", hospital_id AS "hospitalId", created_by AS "createdBy",
  patient_record_id AS "patientRecordId", patient, encounter, policy, stage,
  stage_history AS "stageHistory", stage_data AS "stageData", is_closed AS "isClosed",
  closed_at AS "closedAt", documents, status_note AS "statusNote",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const completedCondition = "(is_closed OR stage = 'CLOSED')";

export async function listTenantClaims(hospitalId: string): Promise<ClaimRecord[]> {
  const rows = await query<ClaimRecord>(
    `SELECT ${columns} FROM claim_cases WHERE hospital_id = $1 ORDER BY updated_at DESC`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function listClaimsByStatus(hospitalId: string, completed: boolean): Promise<ClaimRecord[]> {
  const rows = await query<ClaimRecord>(
    `SELECT ${columns} FROM claim_cases
     WHERE hospital_id = $1 AND ${completed ? completedCondition : `NOT ${completedCondition}`}
     ORDER BY ${completed ? "closed_at DESC NULLS LAST, updated_at DESC" : "updated_at DESC"}`,
    [hospitalId],
  );
  return rows.map(compact);
}

/** Pass lock inside a transaction to stop concurrent updates overwriting each other. */
export async function findTenantClaim(
  id: string,
  hospitalId: string,
  options: { client?: Queryable; lock?: boolean } = {},
): Promise<ClaimRecord | null> {
  const [row] = await query<ClaimRecord>(
    `SELECT ${columns} FROM claim_cases WHERE id = $1 AND hospital_id = $2 ${options.lock ? "FOR UPDATE" : ""}`,
    [id, hospitalId],
    options.client,
  );
  return row ? compact(row) : null;
}

export async function insertClaim(
  claim: Pick<ClaimRecord, "hospitalId" | "createdBy" | "patientRecordId" | "patient" | "encounter" | "policy" | "stage" | "stageHistory" | "stageData">,
): Promise<ClaimRecord> {
  const [row] = await query<ClaimRecord>(
    `INSERT INTO claim_cases (id, hospital_id, created_by, patient_record_id, patient, encounter, policy, stage, stage_history, stage_data)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${columns}`,
    [
      newId(), claim.hospitalId, claim.createdBy, claim.patientRecordId ?? null,
      JSON.stringify(claim.patient), JSON.stringify(claim.encounter), JSON.stringify(claim.policy),
      claim.stage, JSON.stringify(claim.stageHistory), JSON.stringify(claim.stageData),
    ],
  );
  return compact(row);
}

export async function saveClaim(claim: ClaimRecord, client: Queryable): Promise<ClaimRecord> {
  const [row] = await query<ClaimRecord>(
    `UPDATE claim_cases SET encounter = $3, policy = $4, stage = $5, stage_history = $6, stage_data = $7,
       is_closed = $8, closed_at = $9, documents = $10, status_note = $11, updated_at = now()
     WHERE id = $1 AND hospital_id = $2 RETURNING ${columns}`,
    [
      claim._id, claim.hospitalId, JSON.stringify(claim.encounter), JSON.stringify(claim.policy), claim.stage,
      JSON.stringify(claim.stageHistory), JSON.stringify(claim.stageData), claim.isClosed,
      claim.closedAt ?? null, JSON.stringify(claim.documents), claim.statusNote ?? null,
    ],
    client,
  );
  return compact(row);
}

export async function countClaimsByStage(
  hospitalId: string,
): Promise<Array<{ _id: string; count: number; closedCount: number }>> {
  return query(
    `SELECT CASE stage WHEN $2 THEN $3 WHEN 'CLOSED' THEN $4 ELSE stage END AS "_id",
       count(*)::int AS "count",
       (count(*) FILTER (WHERE ${completedCondition}))::int AS "closedCount"
     FROM claim_cases WHERE hospital_id = $1 GROUP BY 1`,
    [hospitalId, WorkflowStage.REGISTER, WorkflowStage.ASSESS_VERIFY, WorkflowStage.SETTLE_CLOSE],
  );
}
