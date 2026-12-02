import app from "./app";
import { connectToDatabase } from "./config/db";
import { env } from "./config/env";

async function startServer(): Promise<void> {
  await connectToDatabase();
  app.listen(env.PORT, () => {
    console.info(`API listening on port ${env.PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((error: unknown) => {
    console.error("Failed to start API", error);
    process.exitCode = 1;
  });
}
