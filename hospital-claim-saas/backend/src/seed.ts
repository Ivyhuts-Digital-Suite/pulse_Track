import mongoose from "mongoose";
import { connectToDatabase } from "./config/db";
import { AuditLog } from "./models/AuditLog.model";
import { ClaimCase } from "./models/ClaimCase.model";
import { ChatMessage } from "./models/ChatMessage.model";
import { Patient } from "./models/Patient.model";
import { demoPassword, demoUsers, seedDemoTenantAndUsers } from "./services/demoSeed.service";

async function seed(): Promise<void> {
  try {
    await connectToDatabase();
    const hospital = await seedDemoTenantAndUsers();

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
