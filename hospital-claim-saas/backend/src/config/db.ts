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

pool.on("error", (error) => console.error("Idle Postgres connection failed", error));

export type Queryable = Pool | PoolClient;

const networkCodes = new Set(["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH"]);

/** Whether the database could not be reached or dropped the connection, rather than rejecting the query itself. */
export function isConnectionError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return (typeof code === "string" && networkCodes.has(code)) || /connection terminated|connection timeout/i.test(error.message);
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
    connection.release(isConnectionError(failure) ? (failure as Error) : undefined);
  }
}

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((rollbackError: unknown) => {
      console.error("Transaction rollback failed", rollbackError);
    });
    throw error;
  } finally {
    client.release();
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
