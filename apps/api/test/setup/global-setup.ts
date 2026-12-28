import { execFileSync } from "node:child_process";
import { createDb } from "@toumun/db";
import { assertTestDatabase, testDatabaseUrl } from "./test-db";

const REPO_ROOT = new URL("../../../../", import.meta.url).pathname;
const EXTENSIONS = ["postgis", "ltree", "pg_trgm", "citext", "btree_gist", "unaccent"];

/** Creates the test database if needed, wipes it, then applies the real migrations and the demo seed. */
export default async function setup() {
  const url = testDatabaseUrl();
  assertTestDatabase(url);
  const name = new URL(url).pathname.slice(1);

  // CREATE DATABASE has to be issued from another database on the same server.
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";
  const admin = createDb(maintenance.toString()).$client;
  try {
    const exists = await admin.query("select 1 from pg_database where datname = $1", [name]);
    if (exists.rowCount === 0) await admin.query(`create database "${name}"`);
  } finally {
    await admin.end();
  }

  const pool = createDb(url).$client;
  try {
    const current = await pool.query<{ db: string }>("select current_database() as db");
    assertTestDatabase(`postgres://x/${current.rows[0]!.db}`);
    await pool.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
    for (const ext of EXTENSIONS) await pool.query(`create extension if not exists ${ext}`);
  } finally {
    await pool.end();
  }

  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: "test" };
  for (const script of ["migrate", "seed"]) {
    execFileSync("pnpm", ["--filter", "@toumun/db", script], { cwd: REPO_ROOT, env, stdio: ["ignore", "ignore", "inherit"] });
  }
}
