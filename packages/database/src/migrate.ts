import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/mysql2/migrator";

import { createDatabase } from "./connection.js";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const database = createDatabase();

try {
  await migrate(database.db, { migrationsFolder });
  process.stdout.write("Sunaar database migrations applied successfully.\n");
} finally {
  await database.close();
}
