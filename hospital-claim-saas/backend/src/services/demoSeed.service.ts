import bcrypt from "bcryptjs";
import { query } from "../config/db";
import { newId } from "../repositories/shared";
import { UserRole } from "../types/workflow.types";

export const demoPassword = "Password@123";
/** Demo logins that no longer have a seed. Their passwords are public too, so they stay out of the mailbox and Drive. */
export const retiredDemoEmails = ["frontdesk@hospital.com"];
export const demoUsers = [
  { name: "Hospital Admin", email: "admin@hospital.com", role: UserRole.ADMIN, department: "Administration" },
  { name: "Clinical User", email: "clinical@hospital.com", role: UserRole.CLINICAL, department: "General Surgery" },
  { name: "TPA Desk User", email: "tpa@hospital.com", role: UserRole.TPA_DESK, department: "TPA & Insurance Cell" },
];

let demoSeedPromise: Promise<void> | null = null;

export function seedDemoUsersIfDatabaseEmpty(): Promise<void> {
  if (!demoSeedPromise) {
    demoSeedPromise = seedIfDatabaseEmpty().catch((error: unknown) => {
      demoSeedPromise = null;
      throw error;
    });
  }
  return demoSeedPromise;
}

export async function seedDemoTenantAndUsers(): Promise<string> {
  const hospitalId = await ensureDemoHospital();
  const passwordHash = await bcrypt.hash(demoPassword, 12);

  for (const demoUser of demoUsers) {
    await query(
      `INSERT INTO users (id, hospital_id, name, email, password_hash, role, department)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (hospital_id, email)
       DO UPDATE SET department = EXCLUDED.department, status = 'ACTIVE', is_active = true, updated_at = now()`,
      [newId(), hospitalId, demoUser.name, demoUser.email, passwordHash, demoUser.role, demoUser.department],
    );
  }

  return hospitalId;
}

async function seedIfDatabaseEmpty(): Promise<void> {
  if ((await query("SELECT 1 FROM users LIMIT 1")).length > 0) {
    return;
  }

  await seedDemoTenantAndUsers();
  console.info("Demo tenant and users seeded into the empty database");
}

async function ensureDemoHospital(): Promise<string> {
  const [hospital] = await query<{ id: string }>(
    `INSERT INTO hospitals (id, name, code, email) VALUES ($1, 'City Care Hospital', 'CITYCARE', 'admin@hospital.com')
     ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
     RETURNING id`,
    [newId()],
  );
  return hospital.id;
}
