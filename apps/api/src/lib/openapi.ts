import { OpenAPIGenerator } from "@orpc/openapi";
import { z } from "zod";
import { contract } from "@toumun/contracts";
import { rateClassOf } from "./rate-limit";

/**
 * The API inventory (phase3plan.md section 5, API9 "improper inventory"): an OpenAPI 3.1 document generated from the
 * same contracts the API serves, so every procedure, its input and its output is listed and nothing is undocumented.
 * Written to docs/api/openapi.json by `pnpm --filter @toumun/api openapi`; test/openapi.test.ts fails when the file
 * is out of date. Each operation also says its rate-limit class.
 */
const zodToJson = {
  condition: (schema: unknown) => schema instanceof z.ZodType,
  convert: (schema: unknown, options: { strategy: "input" | "output" }): [boolean, Record<string, unknown>] => {
    const s = schema as z.ZodType;
    const json = z.toJSONSchema(s, { io: options.strategy, unrepresentable: "any", target: "draft-2020-12" }) as Record<string, unknown>;
    delete json.$schema;
    const required = !s.safeParse(undefined).success;
    return [required, json];
  },
};

export async function openApiDocument(): Promise<Record<string, unknown>> {
  const generator = new OpenAPIGenerator({ schemaConverters: [zodToJson] });
  const doc = (await generator.generate(contract, {
    info: {
      title: "NEIKart API",
      version: "1",
      description:
        "Contract-first oRPC API (POST /rpc/<path>, body {\"json\": input}). Generated from packages/contracts; " +
        "do not edit by hand. Auth: session cookie (websites) or bearer token (apps). Writes are accepted only " +
        "from NEIKart websites or the apps (Origin / Sec-Fetch-Site check).",
    },
    servers: [{ url: "/rpc" }],
  })) as unknown as { paths?: Record<string, Record<string, Record<string, unknown>>> };
  for (const [path, ops] of Object.entries(doc.paths ?? {})) {
    const procedure = path.replace(/^\//, "").replaceAll("/", ".");
    for (const op of Object.values(ops)) op["x-rate-class"] = rateClassOf(procedure);
  }
  return doc as Record<string, unknown>;
}
