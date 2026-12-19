import { installDnsFallback } from "./config/dnsFallback";
import http from "http";
import app from "./app";
import { connectToDatabase } from "./config/db";
import { env } from "./config/env";
import { startMailPolling } from "./modules/gmail/gmail.poller";

// Before any connection is opened: a network whose DNS drops out now and then must not take the API down.
installDnsFallback();

let databaseReady = false;

/**
 * Keeps trying until the database answers, however long that takes: a network that is down for a while
 * (no internet, DNS not answering, a database waking up) must not leave the API stopped for good.
 */
async function connectUntilReady(): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await connectToDatabase();
      return;
    } catch (error) {
      const seconds = Math.min(2 ** attempt, 30);
      console.warn(`Database not reachable (${(error as Error).message}). Trying again in ${seconds}s (attempt ${attempt + 1}).`);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
}

function startServer(): void {
  // The API listens at once, so the screens get a clear answer instead of a refused connection while it connects.
  const server = http.createServer((req, res) => {
    if (databaseReady || req.url?.startsWith("/api/health")) {
      app(req, res);
      return;
    }
    res.writeHead(503, { "Content-Type": "application/json", "Retry-After": "5" });
    res.end(JSON.stringify({ message: "The server is connecting to the database. Please try again in a moment." }));
  });
  server.listen(env.PORT, () => console.info(`Server running on http://localhost:${env.PORT}`));
  void connectUntilReady().then(() => {
    databaseReady = true;
    startMailPolling();
  });
}

if (!process.env.VERCEL) startServer();
