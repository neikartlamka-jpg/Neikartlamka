import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const ROOT_ENV = new URL("../../../../.env", import.meta.url);

/**
 * The database the tests may touch. Either TEST_DATABASE_URL, or the dev DATABASE_URL from the
 * root .env with `_test` added to the database name. The name must end in `_test`: the suite
 * drops and recreates the schema, so it must never point at a database people are using.
 */
export function testDatabaseUrl(): string {
  const explicit = process.env.TEST_DATABASE_URL;
  let url: URL;
  if (explicit) {
    url = new URL(explicit);
  } else {
    const fromFile = existsSync(ROOT_ENV) ? parseEnv(readFileSync(ROOT_ENV, "utf8")).DATABASE_URL : undefined;
    url = new URL(fromFile ?? "postgres://toumun:toumun_dev_only@127.0.0.1:5433/toumun");
    url.pathname = `${url.pathname.replace(/_test$/, "")}_test`;
  }
  assertTestDatabase(url.toString());
  return url.toString();
}

export function assertTestDatabase(url: string | undefined): asserts url is string {
  const name = url ? new URL(url).pathname.slice(1) : "";
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`Refusing to run tests against database "${name}": the name must end in _test.`);
}
