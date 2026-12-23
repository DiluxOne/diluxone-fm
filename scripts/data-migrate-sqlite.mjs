#!/usr/bin/env node
// `npm run data:migrate-sqlite -- <diluxone.db>` (#594): copies every row of the old SQLite records file into the
// PostgreSQL database the environment names (FM_DATABASE_URL, or FM_DATABASE_AUTH=entra), under mar-de-ajo, in one
// transaction, refusing a database that already holds rows. The source is read-only and stays as it was. It prints a
// count per table, never a row's contents. infra/README.md, "Moving the records to PostgreSQL".
import path from "node:path";
import { importSqlite } from "../controller/sqlite-import.ts";
import { openDatabase } from "../controller/store/connect.ts";

// npm runs scripts from the repository: a relative path is the caller's, from where npm was run (INIT_CWD).
const arg = process.argv[2];
const file = arg && path.resolve(process.env.INIT_CWD || process.cwd(), arg);
if (!file) {
  console.error("usage: npm run data:migrate-sqlite -- <diluxone.db>");
  process.exit(2);
}
let db;
try {
  db = await openDatabase(process.env);
  await importSqlite(file, db, { log: (line) => console.log(`data:migrate-sqlite: ${line}`) });
  console.log(`data:migrate-sqlite: done, into ${db.target}; ${file} is unchanged`);
} catch (err) {
  console.error(`data:migrate-sqlite: ${err.message}`);
  process.exitCode = 1;
} finally {
  await db?.close();
}
