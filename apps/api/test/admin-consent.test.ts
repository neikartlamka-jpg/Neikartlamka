import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../src/db";
import { acceptVersionString } from "../src/lib/legal-versions";
import { ok, q, signIn } from "./helpers";

/**
 * AD2: admin-panel staff agree to the Terms of Use and Privacy Policy before entering the panel, on their first
 * sign-in and again whenever either changes version. The panel reads `consentRequired` from account.me (its
 * layout sends staff to /consent) and records the agreement with account.acceptConsent: the same consents row
 * every customer and seller gets (purpose terms_privacy, the notice version, channel, address).
 */

const ADMIN_PHONE = "+919800000300";
let admin: string;
let adminId: string;
let termsVersion: number;

const me = () =>
  ok<{ id: string; roles: string[]; consentRequired: boolean }>("account.me", {}, admin);

/** The Terms page is shared with admin-website.test.ts (another worker): same lock key as there. */
const TERMS_TEST_LOCK = 7_406_001;
let lock: Awaited<ReturnType<typeof db.$client.connect>>;

beforeAll(async () => {
  lock = await db.$client.connect();
  await lock.query("select pg_advisory_lock($1)", [TERMS_TEST_LOCK]);
  admin = await signIn(ADMIN_PHONE);
  adminId = (await me()).id;
  const [t] = await q<{ version: number }>(`select version from cms_pages where slug = 'terms'`);
  termsVersion = t!.version;
});

afterAll(async () => {
  await q(`update cms_pages set version = $1 where slug = 'terms'`, [termsVersion]);
  await lock.query("select pg_advisory_unlock($1)", [TERMS_TEST_LOCK]);
  lock.release();
});

describe("admin staff consent (AD2)", () => {
  it("asks on first entry, records it like every user consent, and asks again when the terms change", async () => {
    // First sign-in: no agreement on file.
    await q(`delete from consents where user_id = $1 and purpose = 'terms_privacy'`, [adminId]);
    const first = await me();
    expect(first.roles).toContain("admin");
    expect(first.consentRequired).toBe(true);

    const accepted = await ok<{ consentRequired: boolean }>(
      "account.acceptConsent",
      { channel: "web" },
      admin,
    );
    expect(accepted.consentRequired).toBe(false);
    const rows = await q<{ notice_version: string; channel: string; withdrawn_at: Date | null }>(
      `select notice_version, channel, withdrawn_at from consents where user_id = $1 and purpose = 'terms_privacy'`,
      [adminId],
    );
    // The version people agree to is the latest one published as needing agreement (lib/legal-versions.ts). Read it
    // now: other test files may publish the shared Terms page while this one runs.
    expect(rows).toEqual([
      { notice_version: await acceptVersionString(db, "terms"), channel: "web", withdrawn_at: null },
    ]);
    expect((await me()).consentRequired).toBe(false);

    // A new version of the terms: asked again before the next entry, and the earlier record stays.
    // (Past every version on file: other test files publish the shared Terms page too.)
    await q(
      `update cms_pages p set version = (select coalesce(max(v.version), p.version) + 1 from cms_page_versions v where v.page_id = p.id)
       where slug = 'terms'`,
    );
    expect((await me()).consentRequired).toBe(true);
    await ok("account.acceptConsent", { channel: "web" }, admin);
    expect((await me()).consentRequired).toBe(false);
    const all = await q(
      `select notice_version from consents where user_id = $1 and purpose = 'terms_privacy' order by given_at`,
      [adminId],
    );
    expect(all).toHaveLength(2);
  });
});
