import bcrypt from "bcryptjs";
import type { HydratedDocument } from "mongoose";
import { Hospital, type HospitalDocument } from "../models/Hospital.model";
import { User } from "../models/User.model";
import { UserRole } from "../types/workflow.types";

export const demoPassword = "Password@123";
export const demoUsers = [
  { name: "Hospital Admin", email: "admin@hospital.com", role: UserRole.ADMIN, department: "Administration" },
  { name: "Front Desk User", email: "frontdesk@hospital.com", role: UserRole.FRONT_DESK, department: "Front Desk / Admissions" },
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

export async function seedDemoTenantAndUsers(): Promise<HydratedDocument<HospitalDocument>> {
  const hospital = await ensureDemoHospital();
  const passwordHash = await bcrypt.hash(demoPassword, 12);

  await Promise.all(demoUsers.map(async (demoUser) => {
    const filter = { hospitalId: hospital._id, email: demoUser.email };
    try {
      await User.updateOne(
        filter,
        {
          $setOnInsert: {
            name: demoUser.name,
            email: demoUser.email,
            role: demoUser.role,
            hospitalId: hospital._id,
            passwordHash,
          },
          $set: { department: demoUser.department, status: "ACTIVE", isActive: true },
        },
        { upsert: true, setDefaultsOnInsert: true },
      );
    } catch (error) {
      if (!isDuplicateKeyError(error) || !(await User.exists(filter))) {
        throw error;
      }
    }
  }));

  return hospital;
}

async function seedIfDatabaseEmpty(): Promise<void> {
  if (await User.countDocuments({}) > 0) {
    return;
  }

  await Promise.all([Hospital.init(), User.init()]);
  if (await User.countDocuments({}) > 0) {
    return;
  }

  await seedDemoTenantAndUsers();
  console.info("Demo tenant and users seeded into the empty database");
}

async function ensureDemoHospital() {
  const filter = { code: "CITYCARE" };
  try {
    const hospital = await Hospital.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          name: "City Care Hospital",
          code: "CITYCARE",
          email: "admin@hospital.com",
          isActive: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    if (!hospital) {
      throw new Error("Unable to create the demo hospital tenant");
    }
    return hospital;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      const hospital = await Hospital.findOne(filter);
      if (hospital) {
        return hospital;
      }
    }
    throw error;
  }
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}
