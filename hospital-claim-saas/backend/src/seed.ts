import { connectToDatabase, disconnectDB, query, transaction } from "./config/db";
import { demoPassword, demoUsers, seedDemoTenantAndUsers } from "./services/demoSeed.service";

async function seed(): Promise<void> {
  try {
    await connectToDatabase();
    const hospitalId = await seedDemoTenantAndUsers();

    await transaction(async (client) => {
      for (const table of ["email_messages", "journeys", "chat_messages", "audit_logs", "claim_cases", "patients"]) {
        await query(`DELETE FROM ${table} WHERE hospital_id = $1`, [hospitalId], client);
      }
    });

    console.info("Demo database seed complete. Reset the City Care tenant's patients, claims (including embedded documents), audit logs, and messages; preserved the tenant and demo accounts.");
    console.info(`Hospital: City Care Hospital (CITYCARE)`);
    console.info(`Demo password for all users: ${demoPassword}`);
    for (const { email, role } of demoUsers) {
      console.info(`  ${role.padEnd(12)} ${email}`);
    }
  } finally {
    await disconnectDB();
  }
}

seed().catch((error: unknown) => {
  console.error("Database seed failed", error);
  process.exitCode = 1;
});
