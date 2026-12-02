import { query } from "../config/db";
import type { UserRole } from "../types/workflow.types";
import { compact, newId } from "./shared";

export type UserStatus = "ACTIVE" | "PENDING_APPROVAL" | "REJECTED";

export interface PublicUser {
  _id: string;
  name: string;
  email: string;
  role: UserRole;
  department?: string;
  status: UserStatus;
  isActive: boolean;
  createdAt: Date;
}

export interface UserWithSecret extends PublicUser {
  hospitalId: string;
  passwordHash: string;
}

const publicColumns = `id AS "_id", name, email, role, department, status, is_active AS "isActive", created_at AS "createdAt"`;
const secretColumns = `${publicColumns}, hospital_id AS "hospitalId", password_hash AS "passwordHash"`;

export async function findUserByEmail(email: string): Promise<UserWithSecret | null> {
  const [row] = await query<UserWithSecret>(
    `SELECT ${secretColumns} FROM users WHERE email = $1 ORDER BY created_at LIMIT 1`,
    [email],
  );
  return row ?? null;
}

export async function findActiveSessionUser(userId: string, hospitalId: string): Promise<UserWithSecret | null> {
  const [row] = await query<UserWithSecret>(
    `SELECT ${secretColumns} FROM users WHERE id = $1 AND hospital_id = $2 AND is_active AND status = 'ACTIVE'`,
    [userId, hospitalId],
  );
  return row ?? null;
}

export async function userEmailExists(hospitalId: string, email: string): Promise<boolean> {
  const rows = await query("SELECT 1 FROM users WHERE hospital_id = $1 AND email = $2", [hospitalId, email]);
  return rows.length > 0;
}

export async function createPendingUser(user: {
  hospitalId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  department?: string;
}): Promise<void> {
  await query(
    `INSERT INTO users (id, hospital_id, name, email, password_hash, role, department, status, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING_APPROVAL', false)`,
    [newId(), user.hospitalId, user.name, user.email, user.passwordHash, user.role, user.department ?? null],
  );
}

export async function listTenantUsers(hospitalId: string, activeOnly = false): Promise<PublicUser[]> {
  const rows = await query<PublicUser>(
    `SELECT ${publicColumns} FROM users
     WHERE hospital_id = $1 ${activeOnly ? "AND is_active AND status = 'ACTIVE'" : ""}
     ORDER BY name`,
    [hospitalId],
  );
  return rows.map(compact);
}

export async function setUserStatus(userId: string, hospitalId: string, status: UserStatus): Promise<PublicUser | null> {
  const [row] = await query<PublicUser>(
    `UPDATE users SET status = $3, is_active = $4, updated_at = now()
     WHERE id = $1 AND hospital_id = $2 RETURNING ${publicColumns}`,
    [userId, hospitalId, status, status === "ACTIVE"],
  );
  return row ? compact(row) : null;
}
