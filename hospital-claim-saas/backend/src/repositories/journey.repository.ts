import { randomBytes } from "crypto";
import { query, type Queryable } from "../config/db";
import type { FileKind, JourneyData, StageNumber } from "../modules/journeys/journey.types";
import { compact, newId } from "./shared";

export interface JourneyRecord {
  _id: string;
  hospitalId: string;
  patientId?: string;
  claimId?: string;
  tag: string;
  data: JourneyData;
  createdAt: Date;
  updatedAt: Date;
}

export interface JourneyFileRecord {
  _id: string;
  journeyId: string;
  stage: StageNumber;
  kind: FileKind;
  originalName: string;
  mimeType: string;
  size: number;
  source: "OPERATOR" | "EMAIL";
  emailMessageId?: string;
  claimDocumentId?: string;
  fields: Record<string, string>;
  rawText: string;
  verified: boolean;
  /** False when only the details of an email attachment could be kept. */
  stored: boolean;
  /** Set when the content is held in Google Drive. */
  driveFileId?: string;
  driveLink?: string;
  uploadedBy?: string;
  uploadedAt: Date;
}

const columns = `id AS "_id", hospital_id AS "hospitalId", patient_id AS "patientId", claim_id AS "claimId",
  tag, data, created_at AS "createdAt", updated_at AS "updatedAt"`;

const fileColumns = `id AS "_id", journey_id AS "journeyId", stage, kind, original_name AS "originalName",
  mime_type AS "mimeType", size, source, email_message_id AS "emailMessageId",
  claim_document_id AS "claimDocumentId", fields, raw_text AS "rawText", verified,
  (content IS NOT NULL OR claim_document_id IS NOT NULL OR drive_file_id IS NOT NULL) AS "stored",
  drive_file_id AS "driveFileId", drive_link AS "driveLink",
  uploaded_by AS "uploadedBy", uploaded_at AS "uploadedAt"`;

export function newJourneyTag(): string {
  return `PT-${randomBytes(4).toString("hex").toUpperCase()}`;
}

/** Returns null when another request has already created the journey. */
export async function insertJourney(
  journey: { hospitalId: string; patientId?: string; claimId?: string; data?: JourneyData },
  client?: Queryable,
): Promise<JourneyRecord | null> {
  const [row] = await query<JourneyRecord>(
    `INSERT INTO journeys (id, hospital_id, patient_id, claim_id, tag, data) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT DO NOTHING RETURNING ${columns}`,
    [newId(), journey.hospitalId, journey.patientId ?? null, journey.claimId ?? null, newJourneyTag(), JSON.stringify(journey.data ?? {})],
    client,
  );
  return row ? compact(row) : null;
}

export async function findJourney(
  id: string,
  hospitalId: string,
  options: { client?: Queryable; lock?: boolean } = {},
): Promise<JourneyRecord | null> {
  const [row] = await query<JourneyRecord>(
    `SELECT ${columns} FROM journeys WHERE id = $1 AND hospital_id = $2 ${options.lock ? "FOR UPDATE" : ""}`,
    [id, hospitalId],
    options.client,
  );
  return row ? compact(row) : null;
}

export async function findJourneyByClaim(claimId: string, hospitalId: string): Promise<JourneyRecord | null> {
  const [row] = await query<JourneyRecord>(
    `SELECT ${columns} FROM journeys WHERE claim_id = $1 AND hospital_id = $2`,
    [claimId, hospitalId],
  );
  return row ? compact(row) : null;
}

export async function findOpenPatientJourney(patientId: string, hospitalId: string): Promise<JourneyRecord | null> {
  const [row] = await query<JourneyRecord>(
    `SELECT ${columns} FROM journeys WHERE patient_id = $1 AND hospital_id = $2 AND claim_id IS NULL AND NOT (data ? 'rejection')`,
    [patientId, hospitalId],
  );
  return row ? compact(row) : null;
}

export async function listJourneys(hospitalId: string): Promise<JourneyRecord[]> {
  const rows = await query<JourneyRecord>(
    `SELECT ${columns} FROM journeys WHERE hospital_id = $1 ORDER BY updated_at DESC`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function saveJourneyData(id: string, data: JourneyData, client?: Queryable): Promise<void> {
  await query("UPDATE journeys SET data = $2, updated_at = now() WHERE id = $1", [id, JSON.stringify(data)], client);
}

export async function touchJourney(id: string, client?: Queryable): Promise<void> {
  await query("UPDATE journeys SET updated_at = now() WHERE id = $1", [id], client);
}

/** Moves a patient's open journey onto their new claim. Returns the journey id, or null if there was none. */
export async function attachClaimToPatientJourney(
  hospitalId: string,
  patientId: string,
  claimId: string,
  client: Queryable,
): Promise<string | null> {
  const [row] = await query<{ id: string }>(
    `UPDATE journeys SET claim_id = $3, data = data - 'draft', updated_at = now()
     WHERE hospital_id = $1 AND patient_id = $2 AND claim_id IS NULL RETURNING id`,
    [hospitalId, patientId, claimId],
    client,
  );
  return row?.id ?? null;
}

export async function listFiles(journeyIds: string[], client?: Queryable): Promise<JourneyFileRecord[]> {
  if (journeyIds.length === 0) return [];
  const rows = await query<JourneyFileRecord>(
    `SELECT ${fileColumns} FROM journey_files WHERE journey_id = ANY($1) AND removed_at IS NULL ORDER BY uploaded_at, id`,
    [journeyIds],
    client,
  );
  return rows.map(compact);
}

export async function findFile(id: string, journeyId: string, client?: Queryable): Promise<JourneyFileRecord | null> {
  const [row] = await query<JourneyFileRecord>(
    `SELECT ${fileColumns} FROM journey_files WHERE id = $1 AND journey_id = $2 AND removed_at IS NULL`,
    [id, journeyId],
    client,
  );
  return row ? compact(row) : null;
}

export async function findFileContent(id: string, journeyId: string): Promise<Buffer | null> {
  const [row] = await query<{ content: Buffer | null }>(
    "SELECT content FROM journey_files WHERE id = $1 AND journey_id = $2 AND removed_at IS NULL",
    [id, journeyId],
  );
  return row?.content ?? null;
}

export interface NewJourneyFile {
  journeyId: string;
  stage: StageNumber;
  kind: FileKind;
  originalName: string;
  mimeType: string;
  size: number;
  content: Buffer | null;
  driveFileId?: string;
  driveLink?: string;
  source: "OPERATOR" | "EMAIL";
  emailMessageId?: string;
  claimDocumentId?: string;
  uploadedBy?: string;
  uploadedAt?: Date;
}

export async function insertFile(file: NewJourneyFile, client?: Queryable): Promise<JourneyFileRecord | null> {
  const [row] = await query<JourneyFileRecord>(
    `INSERT INTO journey_files (id, journey_id, stage, kind, original_name, mime_type, size, content, source,
       email_message_id, claim_document_id, uploaded_by, uploaded_at, drive_file_id, drive_link)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     ON CONFLICT DO NOTHING RETURNING ${fileColumns}`,
    [
      newId(), file.journeyId, file.stage, file.kind, file.originalName, file.mimeType, file.size, file.content,
      file.source, file.emailMessageId ?? null, file.claimDocumentId ?? null, file.uploadedBy ?? null,
      file.uploadedAt ?? new Date(), file.driveFileId ?? null, file.driveLink ?? null,
    ],
    client,
  );
  return row ? compact(row) : null;
}

export async function updateFile(
  id: string,
  changes: { kind: FileKind; verified: boolean; fields: Record<string, string>; rawText: string },
  client: Queryable,
): Promise<JourneyFileRecord> {
  const [row] = await query<JourneyFileRecord>(
    `UPDATE journey_files SET kind = $2, verified = $3, fields = $4, raw_text = $5 WHERE id = $1 RETURNING ${fileColumns}`,
    [id, changes.kind, changes.verified, JSON.stringify(changes.fields), changes.rawText],
    client,
  );
  return compact(row);
}

/** Marks every stored document on a stage as verified, and says which ones were not already. */
export async function verifyStageFiles(
  journeyId: string,
  stage: number,
  client: Queryable,
): Promise<Array<{ _id: string; kind: FileKind; originalName: string }>> {
  return query(
    `UPDATE journey_files SET verified = true
     WHERE journey_id = $1 AND stage = $2 AND removed_at IS NULL AND NOT verified
       AND (content IS NOT NULL OR claim_document_id IS NOT NULL OR drive_file_id IS NOT NULL)
     RETURNING id AS "_id", kind, original_name AS "originalName"`,
    [journeyId, stage],
    client,
  );
}

export async function markFileRemoved(id: string, client: Queryable): Promise<void> {
  await query("UPDATE journey_files SET removed_at = now(), verified = false WHERE id = $1", [id], client);
}

/** Documents, including removed ones, whose content has not reached Google Drive. */
export async function listFilesOutsideDrive(hospitalId: string): Promise<JourneyFileRecord[]> {
  const rows = await query<JourneyFileRecord>(
    `SELECT ${fileColumns} FROM journey_files
     WHERE journey_id IN (SELECT id FROM journeys WHERE hospital_id = $1)
       AND drive_file_id IS NULL AND (content IS NOT NULL OR claim_document_id IS NOT NULL)
     ORDER BY uploaded_at, id`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function moveFileToDrive(id: string, copy: { id: string; link?: string }): Promise<void> {
  await query(
    "UPDATE journey_files SET drive_file_id = $2, drive_link = $3, content = NULL WHERE id = $1 AND drive_file_id IS NULL",
    [id, copy.id, copy.link ?? null],
  );
}

/** Claim documents already copied into a journey, including ones removed there since. */
export async function listImportedDocumentIds(hospitalId: string): Promise<Set<string>> {
  const rows = await query<{ id: string }>(
    `SELECT f.claim_document_id AS id FROM journey_files f JOIN journeys j ON j.id = f.journey_id
     WHERE j.hospital_id = $1 AND f.claim_document_id IS NOT NULL`,
    [hospitalId],
  );
  return new Set(rows.map((row) => row.id));
}

/** Details saved on the earlier two-track journey, kept so they can be carried over. */
export async function listLegacyStepFields(claimId: string, client?: Queryable): Promise<Array<{ stepKey: string; fields: Record<string, string> }>> {
  return query(
    `SELECT step_key AS "stepKey", fields FROM claim_step_records WHERE claim_id = $1 ORDER BY saved_at`,
    [claimId],
    client,
  );
}
