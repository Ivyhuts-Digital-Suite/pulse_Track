import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { env } from "./env";
import { schemaSql } from "./schema";

export const pool = new Pool({
  // pg already treats "require" as "verify-full"; being explicit avoids its deprecation warning.
  connectionString: env.DATABASE_URL.replace("sslmode=require", "sslmode=verify-full"),
  max: process.env.VERCEL ? 3 : 10,
  // A sleeping database can take a while to wake. Serverless requests have less time to spare than a local start.
  connectionTimeoutMillis: process.env.VERCEL ? 10000 : 30000,
  idleTimeoutMillis: 10000,
});

pool.on("error", (error) => console.error(`Idle Postgres connection failed: ${error.message}`));

/** Connections that the network dropped while they were in use. They are closed rather than reused. */
const broken = new WeakSet<object>();

// The pool only listens for errors on idle connections. Without a listener of its own, a connection dropped
// while in use (Neon resetting it during a Gmail or Drive call inside a transaction) would crash the server.
pool.on("connect", (client) => {
  client.on("error", (error) => {
    broken.add(client);
    console.warn(`Postgres connection dropped (${(error as { code?: string }).code ?? error.message}). It will be replaced.`);
  });
});

/** Returns a connection to the pool, or closes it when it failed. */
function release(client: PoolClient, failure?: unknown): void {
  const failed = broken.has(client) || isConnectionError(failure);
  client.release(failed ? (failure instanceof Error ? failure : new Error("Postgres connection dropped")) : undefined);
}

export type Queryable = Pool | PoolClient;

const networkCodes = new Set(["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** Whether the database could not be reached or dropped the connection, rather than rejecting the query itself. */
export function isConnectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (typeof code === "string" && networkCodes.has(code)) || /connection terminated|connection timeout|not queryable/i.test(error.message);
}

/**
 * Takes a connection from the pool, trying once more when the network fails on the way: a brief blip, or a
 * sleeping database waking up. Only opening the connection is retried, never a query, so nothing runs twice.
 */
async function connect(): Promise<PoolClient> {
  try {
    return await pool.connect();
  } catch (error) {
    if (!isConnectionError(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 500));
    return pool.connect();
  }
}

export async function query<Row extends QueryResultRow>(
  text: string,
  values: unknown[] = [],
  client: Queryable = pool,
): Promise<Row[]> {
  if (client !== pool) return (await client.query<Row>(text, values)).rows;
  const connection = await connect();
  let failure: unknown;
  try {
    return (await connection.query<Row>(text, values)).rows;
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    // A broken connection is closed rather than handed to the next request.
    release(connection, failure);
  }
}

const deadlockAttempts = 3;

/**
 * Runs the work in a transaction. With retryDeadlock, a transaction Postgres chose to end to break a deadlock
 * (40P01) runs again, up to three times in all, after a short random pause. Only work that does nothing but
 * write to the database may ask for this: work that sends email or uploads files would do so again.
 */
export async function transaction<T>(work: (client: PoolClient) => Promise<T>, options: { retryDeadlock?: boolean } = {}): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runTransaction(work);
    } catch (error) {
      if (!options.retryDeadlock || (error as { code?: string }).code !== "40P01" || attempt >= deadlockAttempts) throw error;
      console.warn(`Database deadlock; trying again (attempt ${attempt + 1} of ${deadlockAttempts}).`);
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 100));
    }
  }
}

async function runTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect();
  let failure: unknown;
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    failure = error;
    // A dropped connection has nothing to roll back: the database already discarded the transaction.
    if (!broken.has(client)) {
      await client.query("ROLLBACK").catch((rollbackError: unknown) => {
        console.error(`Transaction rollback failed: ${(rollbackError as Error).message}`);
      });
    }
    throw error;
  } finally {
    release(client, failure);
  }
}

let connectionPromise: Promise<void> | null = null;

export function connectDB(): Promise<void> {
  if (!connectionPromise) {
    connectionPromise = transaction(async (client) => {
      // Serialises concurrent cold starts while the tables are being created.
      await client.query("SELECT pg_advisory_xact_lock(727274)");
      await client.query(schemaSql);
    }).then(() => {
      console.info("Connected to Postgres");
    }).catch((error: unknown) => {
      connectionPromise = null;
      throw error;
    });
  }
  return connectionPromise;
}

export const connectToDatabase = connectDB;

export function disconnectDB(): Promise<void> {
  return pool.end();
}
