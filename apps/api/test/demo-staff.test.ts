import { afterAll, describe, expect, it } from "vitest";
import { db } from "../src/db";
import { DEMO_STAFF, syncDemoStaff } from "../src/modules/admin/password-sign-in";
import { q } from "./helpers";

/** Development demo staff (support / finance / catalogue) reach their dashboards without stopping at the staff terms. */

const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
// Any bcrypt-looking string: the sync copies the hash, it never checks it.
const HASH = "$2a$10$abcdefghijklmnopqrstuuJ1lU0b0hV1N8m7m7m7m7m7m7m7m7m7m";

const consents = () =>
  q<{ phone_number: string; notice_version: string; channel: string }>(
    `select u.phone_number, c.notice_version, c.channel from consents c join users u on u.id = c.user_id
     where u.phone_number = any($1::text[]) and c.purpose = 'terms_privacy' and c.withdrawn_at is null order by u.phone_number, c.given_at`,
    [DEMO_STAFF.map((d) => d.phone)],
  );
const version = async () => {
  const r = await q<{ slug: string; version: number }>(`select slug, version from cms_pages where slug in ('terms','privacy')`);
  return `${r.find((x) => x.slug === "terms")?.version ?? 1}:${r.find((x) => x.slug === "privacy")?.version ?? 1}`;
};

let termsBefore: number | undefined;

afterAll(async () => {
  if (termsBefore !== undefined) await q(`update cms_pages set version = $1 where slug = 'terms'`, [termsBefore]);
});

describe("syncDemoStaff records the current staff terms for the demo accounts (development only)", () => {
  it("records once per terms version, and asks again after a change only through a new record", async () => {
    await q(`delete from consents where purpose = 'terms_privacy' and user_id in (select id from users where phone_number = any($1::text[]))`, [
      DEMO_STAFF.map((d) => d.phone),
    ]);
    const ready = await syncDemoStaff(db, HASH, SECRET);
    expect(ready.sort()).toEqual(DEMO_STAFF.map((d) => d.email).sort());
    const v = await version();
    expect(await consents()).toEqual(DEMO_STAFF.map((d) => ({ phone_number: d.phone, notice_version: v, channel: "web" })));

    // Restarting the API doesn't stack records.
    await syncDemoStaff(db, HASH, SECRET);
    expect(await consents()).toHaveLength(DEMO_STAFF.length);

    // New terms: the next sync records the new version (the earlier record stays).
    const [t] = await q<{ version: number }>(`select version from cms_pages where slug = 'terms'`);
    termsBefore = t!.version;
    await q(`update cms_pages set version = version + 1 where slug = 'terms'`);
    await syncDemoStaff(db, HASH, SECRET);
    const after = await consents();
    expect(after).toHaveLength(DEMO_STAFF.length * 2);
    const v2 = await version();
    expect(v2).not.toBe(v);
    expect(after.filter((x) => x.notice_version === v2)).toHaveLength(DEMO_STAFF.length);
  });

  it("does nothing in production or without the development secrets", async () => {
    const before = await consents();
    expect(await syncDemoStaff(db, HASH, undefined)).toEqual([]);
    expect(await syncDemoStaff(db, undefined, SECRET)).toEqual([]);
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await q(`update cms_pages set version = version + 1 where slug = 'terms'`);
      expect(await syncDemoStaff(db, HASH, SECRET)).toEqual([]);
    } finally {
      process.env.NODE_ENV = env;
    }
    expect(await consents()).toEqual(before);
  });

  it("never touches an account that isn't demo staff below admin", async () => {
    const [owner] = await q<{ id: string }>(`select id from users where phone_number = '+919800000300'`);
    const n = async () => (await q(`select 1 from consents where user_id = $1 and purpose = 'terms_privacy'`, [owner!.id])).length;
    const before = await n();
    await syncDemoStaff(db, HASH, SECRET);
    expect(await n()).toBe(before);
  });
});
