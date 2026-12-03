import app from "./app";
import { connectToDatabase } from "./config/db";
import { env } from "./config/env";
import { startMailPolling } from "./modules/gmail/gmail.poller";

async function startServer(): Promise<void> {
  await connectToDatabase();
  app.listen(env.PORT, () => {
    console.info(`Server running on http://localhost:${env.PORT}`);
    startMailPolling();
  });
}

if (!process.env.VERCEL) {
  startServer().catch((error: unknown) => {
    console.error("Failed to start API", error);
    process.exitCode = 1;
  });
}
