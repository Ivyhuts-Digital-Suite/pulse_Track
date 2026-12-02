import { query } from "../config/db";

export async function findActiveHospitalId(code: string): Promise<string | null> {
  const [row] = await query<{ id: string }>("SELECT id FROM hospitals WHERE code = $1 AND is_active", [code]);
  return row?.id ?? null;
}
