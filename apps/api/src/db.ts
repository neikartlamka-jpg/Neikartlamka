import { createDb } from "@toumun/db";
import { env } from "./env";

export const db = createDb(env.DATABASE_URL);
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
