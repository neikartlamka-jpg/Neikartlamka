import { existsSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newPhone, q, rpc, signIn } from "../helpers";
import { SAMPLE_INPUT } from "../samples";

/**
 * The machinery behind test/audit-coverage.test.ts (phase2plan.md exit criterion "every admin action is
 * permission-checked on the server and written to the audit log"). Each group file in this folder lists the admin
 * mutations of one area as steps, in the order they run (a later step may use what an earlier one made).
 */

export const OWNER_PHONE = "+919800000300";

export interface Actor {
  token: string;
  id: string;
}

export interface Ctx {
  /** The seeded owner account (admin + superadmin, second step passed): every step runs as this person unless `as` says otherwise. */
  owner: Actor;
  /** A second superadmin, for two-person flows (they request, the owner decides). */
  admin2: Actor;
  /** Fixtures from the group's setup and ids kept by earlier steps. One object per group. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fx: Record<string, any>;
}

export interface Step {
  /** The procedure, e.g. "admin.couponSave". */
  path: string;
  /** Tells apart two runs of the same procedure in the test name ("create", "update"…). */
  label?: string;
  input: (c: Ctx) => unknown;
  /** Who calls it (default: the owner). The audit row must carry this person's id. */
  as?: (c: Ctx) => Actor;
  /** After a 200 and before the audit check: wait for work the procedure finishes after it answers. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  settle?: (out: any, c: Ctx) => Promise<void>;
  /** After the audit check: keep ids for later steps, put shared data back. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  after?: (out: any, c: Ctx) => unknown;
}

export interface Group {
  name: string;
  setup?: (c: Ctx) => Promise<void>;
  steps: Step[];
  /** Put shared demo data back for the files that run after this one. */
  teardown?: (c: Ctx) => Promise<void>;
  /**
   * Mutations that can't succeed from a plain call here (they need a flow another test file drives), with the
   * reason and where that file checks their audit row: "admin-money.test.ts › <what the test is about>". The test
   * checks that the named file exists and calls the procedure, and that the sample input fails with a 4xx and
   * writes no audit row.
   */
  needsFlow?: Record<string, string>;
}

/** A fresh staff member with exactly these roles (second step passed), e.g. "admin,superadmin". */
export async function staffMember(role: string, name = `Audit ${role}`): Promise<Actor> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, name, phone]);
  return { token, id: u!.id };
}

export async function newCtx(): Promise<Ctx> {
  const token = await signIn(OWNER_PHONE);
  const [u] = await q<{ id: string }>(`select id from users where phone_number = $1`, [OWNER_PHONE]);
  return { owner: { token, id: u!.id }, admin2: await staffMember("admin,superadmin", "Audit Second Admin"), fx: {} };
}

const lastSeq = async () => Number((await q<{ s: string }>(`select coalesce(max(seq), 0)::text as s from audit_logs`))[0]!.s);
const auditRowsSince = (seq: number, actorId: string) =>
  q<{ action: string; entity_type: string }>(`select action, entity_type from audit_logs where seq > $1 and actor_id = $2 order by seq`, [seq, actorId]);

/** What each run found, for the summary line at the end of the file. */
export const results = { verified: new Set<string>(), flows: new Set<string>() };

/** One `it` per step, in order. A step that answers 200 must have written at least one audit row as its caller. */
export function describeGroup(group: Group, ctx: () => Ctx) {
  describe(group.name, () => {
    const c = {} as Ctx;
    beforeAll(async () => {
      Object.assign(c, ctx(), { fx: {} });
      await group.setup?.(c);
    });
    if (group.teardown) afterAll(async () => group.teardown!(c));

    for (const step of group.steps) {
      it(`${step.path}${step.label ? ` (${step.label})` : ""} writes an audit row`, async () => {
        const who = step.as?.(c) ?? c.owner;
        const input = await step.input(c);
        const seq = await lastSeq();
        const r = await rpc(step.path, input, who.token);
        expect(r.status, `${step.path} should succeed with this input, got ${r.status}: ${r.message} ${JSON.stringify(r.body)}`).toBe(200);
        await step.settle?.(r.body, c);
        const rows = await auditRowsSince(seq, who.id);
        expect(rows.length, `${step.path} succeeded but wrote no audit row (add audit() in its handler, in the same transaction)`).toBeGreaterThan(0);
        results.verified.add(step.path);
        await step.after?.(r.body, c);
      });
    }

    for (const [path, ref] of Object.entries(group.needsFlow ?? {})) {
      it(`${path} needs a flow: refused from a plain call, no audit row, covered by ${ref.split(" ")[0]}`, async () => {
        const file = ref.split(" ")[0]!;
        const url = new URL(`../${file}`, import.meta.url);
        expect(existsSync(url), `${path}: NEEDS_FLOW points at ${file}, which doesn't exist`).toBe(true);
        expect(readFileSync(url, "utf8"), `${path}: ${file} never calls it`).toContain(`"${path}"`);
        const seq = await lastSeq();
        const r = await rpc(path, SAMPLE_INPUT[path] ?? {}, c.owner.token);
        expect(r.status, `${path}: ${r.message}`).toBeGreaterThanOrEqual(400);
        expect(r.status, `${path}: ${r.message}`).toBeLessThan(500);
        expect(await auditRowsSince(seq, c.owner.id), `${path} failed but still wrote an audit row`).toEqual([]);
        results.flows.add(path);
      });
    }
  });
}
