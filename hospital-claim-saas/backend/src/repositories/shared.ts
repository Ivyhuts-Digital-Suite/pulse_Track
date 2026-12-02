import { randomBytes } from "crypto";
import { query, type Queryable } from "../config/db";
import type { UserRole } from "../types/workflow.types";

/** 24-character hex identifiers, compatible with records migrated from the previous database. */
export function newId(): string {
  return randomBytes(12).toString("hex");
}

export function isId(value: unknown): value is string {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

/** Drops database NULLs so that absent fields are omitted from API responses. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined)) as T;
}

export interface UserSummary {
  _id: string;
  name: string;
  role: UserRole;
}

export async function userSummaries(ids: string[], client?: Queryable): Promise<Map<string, UserSummary>> {
  if (ids.length === 0) return new Map();
  const rows = await query<UserSummary>(
    `SELECT id AS "_id", name, role FROM users WHERE id = ANY($1)`,
    [[...new Set(ids)]],
    client,
  );
  return new Map(rows.map((row) => [row._id, row]));
}
