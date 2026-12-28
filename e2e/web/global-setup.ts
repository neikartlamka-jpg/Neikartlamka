import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CUSTOMER_PHONE, PRODUCT_SLUG, SELLER_PHONE } from "./tests/helpers";

/**
 * Local runs only: every run buys the test product, and unfinished test orders keep their stock held,
 * so top its shelf count up before each run. Skipped against any non-local database.
 */
const here = dirname(fileURLToPath(import.meta.url));

export default async function globalSetup() {
  if (process.env.E2E_RESET_STOCK === "0") return;
  const env = readFileSync(resolve(here, "../../.env"), "utf8");
  const url =
    process.env.DATABASE_URL ?? /^DATABASE_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, "");
  if (!url || !/@(localhost|127\.0\.0\.1)[:/]/.test(url)) return;
  await resetDemoOtpLimits(/^VALKEY_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, ""));
  const require = createRequire(resolve(here, "../../packages/db/package.json"));
  const { Client } = require("pg") as typeof import("pg");
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query(
      `update inventory i set on_hand = i.reserved + 200
         from product_variants v join products p on p.id = v.product_id
        where p.slug = $1 and i.variant_id = v.id and i.on_hand - i.reserved < 50`,
      [PRODUCT_SLUG],
    );
    // product-approval.spec.ts lists a new "E2E steel tiffin …" each run: archive earlier ones so they don't
    // pile up in Latest products and search on the dev site.
    await db.query(
      `update products set status = 'archived', updated_at = now()
        where title like 'E2E steel tiffin %' and status = 'active'`,
    );
    // admin-product-approvals.spec.ts does the same with its own products (left live, or waiting if a run stopped).
    await db.query(
      `update products set status = 'archived', pending_changes = null, updated_at = now()
        where title ~ '^E2E (brass lamp|clay pot|bamboo stool|cane mat|cane tray) [0-9a-z]{6,12}( with shade)?$'
          and (status in ('active', 'pending_review') or pending_changes is not null)`,
    );
    await cleanE2eLeftovers(db);
  } finally {
    await db.end();
  }
}

type Query = { query: (text: string, params?: unknown[]) => Promise<{ rowCount: number | null }> };

/**
 * Local runs only (called after the local-database check above). Admin specs leave work items behind that pile up in
 * the dev panel; each run retires the earlier ones. Matches only what the specs create (their exact E2E labels and
 * the reserved e2e-…@demo.neikart.test addresses), never other data, and never touches append-only tables
 * (audit_logs, cms_page_versions): everything here is an ordinary status change, so the history stays intact.
 * Exported so it can be run on its own: `pnpm exec tsx -e "…cleanE2eLeftovers…"`.
 */
export async function cleanE2eLeftovers(db: Query) {
  const done: Record<string, number> = {};
  const run = async (name: string, text: string) => {
    done[name] = (await db.query(text)).rowCount ?? 0;
  };
  // admin-staff.spec.ts: one-day shop commission rules 400–700 days ahead, labelled "E2E <ms>". They never priced an
  // order (they start in the future), so retiring them changes nothing a customer or seller saw.
  await run(
    "commissionRulesRetired",
    `update commission_rules set status = 'retired', retired_at = now()
      where note ~ '^E2E [0-9]{13}$' and scope = 'seller' and status in ('active', 'pending_approval')
        and valid_from > now() and valid_to is not null and valid_to - valid_from <= interval '1 day'`,
  );
  // Their approval requests ("E2E <ms>: two-person rule", older runs "E2E: two-person rule") and admin-money.spec.ts's ₹15 goodwill adjustments
  // ("E2E goodwill <stamp>") that were left waiting: marked expired, exactly as the approvals.expire job does.
  await run(
    "approvalRequestsExpired",
    `update approval_requests set status = 'expired'
      where status = 'pending' and (
        (kind = 'commission_change' and reason ~ '^E2E( [0-9]{13})?: two-person rule$')
        or (kind = 'ledger_adjustment' and reason ~ '^E2E goodwill [a-z0-9]+$' and amount_paise = 1500))`,
  );
  // admin-staff.spec.ts invites "e2e-<ms>@demo.neikart.test" (a reserved test domain), then deactivates them. Earlier
  // runs' accounts lose their staff role (so they leave the staff list), stay blocked, are marked as test accounts
  // (kept out of reports and broadcasts) and are signed out. Unused invites to those addresses are removed.
  const E2E_STAFF = `email ~ '^e2e-[0-9]+@demo\\.neikart\\.test$'`;
  await run("staffSessionsEnded", `delete from sessions where user_id in (select id from users where ${E2E_STAFF})`);
  await run(
    "staffAccountsRetired",
    `update users set role = 'customer', banned = true, ban_reason = coalesce(ban_reason, 'E2E test account'),
        is_test_user = true, updated_at = now()
      where ${E2E_STAFF} and (role <> 'customer' or not banned or not is_test_user)`,
  );
  await run("staffInvitesRemoved", `delete from staff_invites where accepted_at is null and ${E2E_STAFF}`);
  // admin-seller-approvals.spec.ts applies as "E2E <Bamboo Crafts|Spice House|Fresh Mart> <base36 ms>" (legal name
  // "… Traders") from a random +917… phone; one-off browser checks used "E2E Area Check|Seller". Sellers can't be
  // deleted, so earlier runs' shops are closed instead: the owner becomes a test account (kept out of the approval
  // queues, their counts and reports), open applications are rejected and approved shops suspended (their pages
  // leave the site). Shops with any order are never touched; the demo and real shops don't match these names.
  const E2E_SELLER = `se.display_name ~ '^E2E (Bamboo Crafts|Spice House|Fresh Mart) [0-9a-z]{6,12}$'
      and se.legal_name = se.display_name || ' Traders'
    or se.display_name ~ '^E2E Area (Check|Seller)( Traders)?$' and se.legal_name ~ '^E2E Area (Check|Seller) Traders$'`;
  const E2E_SELLERS = `select se.id from sellers se join users u on u.id = se.owner_user_id
      where (${E2E_SELLER}) and not se.is_platform_owned and u.phone_number ~ '^\\+917[0-9]{9}$'
        and u.role in ('seller', 'customer') and not exists (select 1 from seller_orders so where so.seller_id = se.id)`;
  await run(
    "sellerOwnersMarkedTest",
    `update users set is_test_user = true, updated_at = now()
      where not is_test_user and id in (select owner_user_id from sellers where id in (${E2E_SELLERS}))`,
  );
  await run(
    "sellerApplicationsClosed",
    `update sellers set status = 'rejected', review_note = coalesce(review_note, 'E2E test application, closed automatically'),
        updated_at = now()
      where status in ('draft', 'kyc_pending', 'needs_changes') and id in (${E2E_SELLERS})`,
  );
  await run(
    "sellerShopsSuspended",
    `update sellers set status = 'suspended', suspended_at = coalesce(suspended_at, now()),
        suspend_reason = coalesce(suspend_reason, 'E2E test shop, closed automatically'), updated_at = now()
      where status = 'active' and id in (${E2E_SELLERS})`,
  );
  return done;
}

const resp = (args: string[]) =>
  `*${args.length}\r\n${args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join("")}`;

/**
 * Every run signs the demo customer and shop owner in by SMS code, and the API allows a number only 3 codes
 * every 15 minutes and 10 a day (apps/api/src/lib/otp-guard.ts). On a local Valkey only, clear today's counts
 * for those two numbers so reruns aren't refused; the limits themselves stay as they are.
 */
async function resetDemoOtpLimits(valkeyUrl: string | undefined) {
  if (!valkeyUrl) return;
  const u = new URL(valkeyUrl);
  if (!["localhost", "127.0.0.1"].includes(u.hostname)) return;
  const now = Date.now();
  const quarter = Math.floor(now / (15 * 60_000));
  const istDay = new Date(now + 330 * 60_000).toISOString().slice(0, 10);
  const keys = [CUSTOMER_PHONE, SELLER_PHONE].flatMap((phone) => [
    `tb:development:otp:phone:${phone}:q${quarter}`,
    `tb:development:otp:phone:${phone}:d${istDay}`,
  ]);
  // The admin sign-in lockout (5 wrong tries per 15 minutes): admin.spec.ts tries a wrong password on purpose, and
  // every local request counts as the same address ("unknown"), so clear the local counters too.
  keys.push(
    "tb:development:admin-signin:ip:unknown",
    "tb:development:admin-signin:email:nobody@example.com",
    ...(process.env.E2E_ADMIN_EMAIL ? [`tb:development:admin-signin:email:${process.env.E2E_ADMIN_EMAIL.toLowerCase()}`] : []),
  );
  const auth = u.password
    ? ["AUTH", ...(u.username ? [decodeURIComponent(u.username)] : []), decodeURIComponent(u.password)]
    : null;
  await new Promise<void>((done) => {
    const sock = connect(Number(u.port || 6379), u.hostname);
    const finish = () => {
      sock.destroy();
      done();
    };
    sock.setTimeout(2_000, finish);
    sock.on("error", finish);
    sock.on("connect", () => {
      if (auth) sock.write(resp(auth));
      sock.write(resp(["DEL", ...keys]));
    });
    // Each reply here is one line; stop after the last one.
    let replies = 0;
    sock.on("data", (b) => {
      replies += (b.toString().match(/\r\n/g) ?? []).length;
      if (replies >= (auth ? 2 : 1)) finish();
    });
  });
}
