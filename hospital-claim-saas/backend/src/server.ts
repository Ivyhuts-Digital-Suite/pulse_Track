import app from "./app";
import { connectToDatabase } from "./config/db";
import { env } from "./config/env";
import { startMailPolling } from "./modules/gmail/gmail.poller";

/** Tries again after a failed connection, so that one slow or dropped attempt does not leave the API down. */
async function connectWithRetry(attempts = 5): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await connectToDatabase();
    } catch (error) {
      if (attempt >= attempts) throw error;
      const seconds = 2 ** attempt;
      console.warn(`Database not reachable (${(error as Error).message}). Trying again in ${seconds}s (${attempt + 1} of ${attempts}).`);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
}

async function startServer(): Promise<void> {
  await connectWithRetry();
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
