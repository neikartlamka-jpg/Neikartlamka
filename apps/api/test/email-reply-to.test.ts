import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clearMessageSettingsCache } from "../src/lib/message-settings";
import { emailMessage, sendEmail } from "../src/lib/notify";
import { ok, q, signIn } from "./helpers";

/** CW7: every outgoing email replies to the support address from Settings → Business details, or to nobody. */

const ADMIN_PHONE = "+919800000300";
let saved: unknown = null;

beforeAll(async () => {
  const [row] = await q<{ value: unknown }>(`select value from settings where key = 'platform'`);
  saved = row?.value ?? null;
});

afterAll(async () => {
  if (saved === null) await q(`delete from settings where key = 'platform'`);
  else
    await q(`update settings set value = $1::jsonb where key = 'platform'`, [
      JSON.stringify(saved),
    ]);
  clearMessageSettingsCache();
});

describe("email reply-to (CW7)", () => {
  it("has no Reply-To while no support address is saved", async () => {
    await q(`delete from settings where key = 'platform'`);
    clearMessageSettingsCache();
    const m = await emailMessage("customer@example.com", "Hello", "Body");
    expect(m).not.toHaveProperty("replyTo");
    expect(m).toMatchObject({ to: "customer@example.com", subject: "Hello", text: "Body" });
  });

  it("uses the support address an admin saved, at once, on every email", async () => {
    const admin = await signIn(ADMIN_PHONE);
    await ok(
      "admin.updatePlatform",
      {
        legalName: "NEIKart Test Pvt Ltd",
        grievanceOfficer: "Test Officer",
        supportPhone: "+91 98000 00000",
        supportEmail: "care@example.com",
        address: "Churachandpur, Manipur 795128",
      },
      admin,
    );
    expect((await emailMessage("a@example.com", "One", "x")).replyTo).toBe("care@example.com");
    const attached = await emailMessage("b@example.com", "Two", "y", [
      { filename: "invoice.pdf", content: new Uint8Array([1, 2]), contentType: "application/pdf" },
    ]);
    expect(attached.replyTo).toBe("care@example.com");
    expect(attached.attachments).toHaveLength(1);

    // The console fallback (no SMTP) shows it too, so it can be checked in development.
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await sendEmail("c@example.com", "Three", "z");
    expect(String(info.mock.calls[0]?.[0])).toContain("reply-to=care@example.com");
    info.mockRestore();

    // Cleared from the settings again: no Reply-To.
    await q(`update settings set value = value - 'supportEmail' where key = 'platform'`);
    clearMessageSettingsCache();
    expect(await emailMessage("d@example.com", "Four", "w")).not.toHaveProperty("replyTo");
  });
});
