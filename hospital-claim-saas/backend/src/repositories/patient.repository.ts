import { query, type Queryable } from "../config/db";
import { compact, newId } from "./shared";

export interface PatientRecord {
  _id: string;
  hospitalId: string;
  uhid: string;
  fullName: string;
  dateOfBirth?: Date;
  age?: number;
  gender?: string;
  address?: string;
  email?: string;
  idVerificationReference: string;
  verificationMethod: "OCR" | "MANUAL";
  createdAt: Date;
  updatedAt: Date;
}

const columns = `p.id AS "_id", p.hospital_id AS "hospitalId", p.uhid, p.full_name AS "fullName",
  p.date_of_birth AS "dateOfBirth", p.age, p.gender, p.address, p.email,
  p.id_verification_reference AS "idVerificationReference", p.verification_method AS "verificationMethod",
  p.created_at AS "createdAt", p.updated_at AS "updatedAt"`;

export async function listTenantPatients(hospitalId: string): Promise<PatientRecord[]> {
  const rows = await query<PatientRecord>(
    `SELECT ${columns} FROM patients p WHERE p.hospital_id = $1 ORDER BY p.updated_at DESC`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function findTenantPatient(id: string, hospitalId: string): Promise<PatientRecord | null> {
  const [row] = await query<PatientRecord>(
    `SELECT ${columns} FROM patients p WHERE p.id = $1 AND p.hospital_id = $2`,
    [id, hospitalId],
  );
  return row ? compact(row) : null;
}

export async function patientUhidExists(hospitalId: string, uhid: string): Promise<boolean> {
  const rows = await query("SELECT 1 FROM patients WHERE hospital_id = $1 AND uhid = $2", [hospitalId, uhid]);
  return rows.length > 0;
}

export async function insertPatient(
  patient: Pick<PatientRecord, "hospitalId" | "uhid" | "fullName" | "dateOfBirth" | "age" | "gender" | "address" | "email" | "verificationMethod">,
): Promise<PatientRecord> {
  const [row] = await query<PatientRecord>(
    `INSERT INTO patients AS p (id, hospital_id, uhid, full_name, date_of_birth, age, gender, address, email, verification_method)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING ${columns}`,
    [
      newId(), patient.hospitalId, patient.uhid, patient.fullName, patient.dateOfBirth ?? null,
      patient.age ?? null, patient.gender ?? null, patient.address ?? null, patient.email ?? null, patient.verificationMethod,
    ],
  );
  return compact(row);
}

export async function setPatientEmail(id: string, hospitalId: string, email: string, client?: Queryable): Promise<void> {
  await query(
    "UPDATE patients SET email = $3, updated_at = now() WHERE id = $1 AND hospital_id = $2",
    [id, hospitalId, email || null],
    client,
  );
}
