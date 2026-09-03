import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { createPool, type Pool, type PoolOptions } from "mysql2/promise";

import * as tables from "./schema.js";

export type SunaarDatabase = MySql2Database<typeof tables>;
export type TransactionClient = Parameters<
  Parameters<SunaarDatabase["transaction"]>[0]
>[0];

export type DatabaseOptions = {
  connectionLimit?: number;
  ssl?: boolean;
  deadlockRetries?: number;
};

export type DatabaseHandle = {
  db: SunaarDatabase;
  pool: Pool;
  transaction: <T>(operation: (tx: TransactionClient) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

function requireConnectionUrl(value?: string): string {
  const connectionUrl = value ?? process.env.DATABASE_URL;
  if (!connectionUrl) {
    throw new Error(
      "DATABASE_URL is required. Example: mysql://user:password@127.0.0.1:3306/sunaar_local",
    );
  }
  return connectionUrl;
}

function toPoolOptions(connectionUrl: string, options: DatabaseOptions): PoolOptions {
  const url = new URL(connectionUrl);
  if (url.protocol !== "mysql:") {
    throw new Error("DATABASE_URL must use the mysql:// protocol");
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!database) {
    throw new Error("DATABASE_URL must include a database name");
  }

  const sslFromEnvironment = process.env.DATABASE_SSL?.toLowerCase() === "true";
  const sslFromUrl = ["true", "required", "verify_identity"].includes(
    (url.searchParams.get("ssl") ?? url.searchParams.get("ssl-mode") ?? "").toLowerCase(),
  );
  const ssl = options.ssl ?? (sslFromEnvironment || sslFromUrl);

  const poolOptions: PoolOptions = {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    connectionLimit:
      options.connectionLimit ?? Number(process.env.DATABASE_POOL_SIZE ?? 10),
    waitForConnections: true,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
    timezone: "Z",
    charset: "utf8mb4",
    supportBigNumbers: true,
  };
  return ssl ? { ...poolOptions, ssl: { rejectUnauthorized: true } } : poolOptions;
}

const isRetryableTransactionFailure = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === "object"; depth += 1) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (
      candidate.code === "ER_LOCK_DEADLOCK" ||
      candidate.code === "ER_LOCK_WAIT_TIMEOUT" ||
      candidate.errno === 1213 ||
      candidate.errno === 1205
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
};

const retryDelay = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, Math.min(100, 10 * 2 ** attempt)));

async function runTransactionWithRetry<T>(
  database: SunaarDatabase,
  operation: (tx: TransactionClient) => Promise<T>,
  retries: number,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await database.transaction(operation, { isolationLevel: "read committed" });
    } catch (error) {
      if (!isRetryableTransactionFailure(error) || attempt >= retries) throw error;
      await retryDelay(attempt);
      attempt += 1;
    }
  }
}

export function createDatabase(
  connectionUrl?: string,
  options: DatabaseOptions = {},
): DatabaseHandle {
  const resolvedUrl = requireConnectionUrl(connectionUrl);
  const pool = createPool(toPoolOptions(resolvedUrl, options));
  const db = drizzle(pool, { schema: tables, mode: "default" });
  const deadlockRetries = Math.max(0, Math.min(5, options.deadlockRetries ?? 3));

  return {
    db,
    pool,
    // Repository transactions combine locking reads with subsequent hydrated
    // reads. READ COMMITTED guarantees the hydrated read observes the row
    // version acquired after waiting for FOR UPDATE instead of an earlier
    // repeatable-read snapshot. Bounded retry handles MySQL's expected
    // deadlock/lock-timeout victim without hiding non-transient failures.
    transaction: <T>(operation: (tx: TransactionClient) => Promise<T>) =>
      runTransactionWithRetry(db, operation, deadlockRetries),
    close: () => pool.end(),
  };
}

export function withTransaction<T>(
  database: SunaarDatabase,
  operation: (tx: TransactionClient) => Promise<T>,
): Promise<T> {
  return runTransactionWithRetry(database, operation, 3);
}
