import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { connectToDatabase } from "./config/db";
import { Hospital } from "./models/Hospital.model";
import { User } from "./models/User.model";
import { AuditLog } from "./models/AuditLog.model";
import { ClaimCase } from "./models/ClaimCase.model";
import { ChatMessage } from "./models/ChatMessage.model";
import { Patient } from "./models/Patient.model";
import { UserRole } from "./types/workflow.types";

const demoPassword = "Password@123";
const demoUsers = [
  { name: "Hospital Admin", email: "admin@hospital.com", role: UserRole.ADMIN, department: "Administration" },
  { name: "Front Desk User", email: "frontdesk@hospital.com", role: UserRole.FRONT_DESK, department: "Front Desk / Admissions" },
  { name: "Clinical User", email: "clinical@hospital.com", role: UserRole.CLINICAL, department: "General Surgery" },
  { name: "TPA Desk User", email: "tpa@hospital.com", role: UserRole.TPA_DESK, department: "TPA & Insurance Cell" },
];

async function seed(): Promise<void> {
  try {
    await connectToDatabase();
    const hospital = await Hospital.findOneAndUpdate(
      { code: "CITYCARE" },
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
    const passwordHash = await bcrypt.hash(demoPassword, 12);

    for (const demoUser of demoUsers) {
      await User.updateOne(
        { hospitalId: hospital._id, email: demoUser.email },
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
    }

    const tenantFilter = { hospitalId: hospital._id };
    await Promise.all([
      ClaimCase.deleteMany(tenantFilter),
      Patient.deleteMany(tenantFilter),
      AuditLog.deleteMany(tenantFilter),
      ChatMessage.deleteMany(tenantFilter),
    ]);

    console.info("Demo database seed complete. Reset the City Care tenant's patients, claims (including embedded documents), audit logs, and messages; preserved the tenant and demo accounts.");
    console.info(`Hospital: City Care Hospital (CITYCARE)`);
    console.info(`Demo password for all users: ${demoPassword}`);
    for (const { email, role } of demoUsers) {
      console.info(`  ${role.padEnd(12)} ${email}`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

seed().catch((error: unknown) => {
  console.error("Database seed failed", error);
  process.exitCode = 1;
});
