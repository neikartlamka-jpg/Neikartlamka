import { describe, expect, it } from "vitest";
import { drainQueuedNotifications, expectError, newCustomer, ok, place, q, rpc, shop } from "./helpers";

const token = (n: string) => `ExponentPushToken[test${n.padEnd(16, "x")}]`;

describe("push devices", () => {
  it("registers, moves between accounts and unregisters an Expo token", async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    const t = token(String(Date.now()));
    expectError(await rpc("devices.register", { token: t, platform: "android", app: "customer" }), "UNAUTHORIZED");
    expectError(await rpc("devices.register", { token: "not-a-token", platform: "android", app: "customer" }, a.token), "BAD_REQUEST");

    await ok("devices.register", { token: t, platform: "android", app: "customer", appVersion: "0.1.0" }, a.token);
    await ok("devices.register", { token: t, platform: "android", app: "customer" }, a.token);
    expect(await q(`select user_id from devices where push_token = $1`, [t])).toEqual([{ user_id: a.userId }]);

    // Same phone, other account: the token follows the person now signed in.
    await ok("devices.register", { token: t, platform: "android", app: "customer" }, b.token);
    expect(await q(`select user_id from devices where push_token = $1`, [t])).toEqual([{ user_id: b.userId }]);

    // Someone else's token is left alone.
    await ok("devices.unregister", { token: t }, a.token);
    expect(await q(`select 1 from devices where push_token = $1`, [t])).toHaveLength(1);
    await ok("devices.unregister", { token: t }, b.token);
    expect(await q(`select 1 from devices where push_token = $1`, [t])).toHaveLength(0);
  });

  it("order updates queue an app push only for customers with a phone registered, and WhatsApp is never sent as a push", async () => {
    const s = await shop(102);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    await ok("devices.register", { token: token(`o${Date.now()}`), platform: "ios", app: "customer" }, c.token);
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    await ok("seller.orderAction", { id: o.sellerOrderIds[0], action: "accept" }, s.token);

    const pushes = await q<{ template_code: string; status: string }>(`select template_code, status from notifications where user_id = $1 and channel = 'push' order by created_at`, [c.userId]);
    expect(pushes.map((p) => p.template_code)).toEqual(["order.placed", "order.accepted"]);
    expect(pushes.every((p) => !p.template_code.startsWith("whatsapp:"))).toBe(true);

    // An old-style WhatsApp row (channel 'push' + 'whatsapp:' prefix) still goes out as WhatsApp.
    await q(`insert into notifications (user_id, channel, template_code, title, body, status) values ($1, 'push', 'whatsapp:order.packed', 't', 'b', 'queued')`, [c.userId]);
    await drainQueuedNotifications();
    const left = await q(`select 1 from notifications where user_id = $1 and status <> 'sent' and channel in ('push', 'whatsapp')`, [c.userId]);
    expect(left).toHaveLength(0);

    const other = await newCustomer();
    const o2 = await place(other, [{ variantId: v.id, qty: 1 }], "cod");
    await ok("seller.orderAction", { id: o2.sellerOrderIds[0], action: "accept" }, s.token);
    expect(await q(`select 1 from notifications where user_id = $1 and channel = 'push'`, [other.userId])).toHaveLength(0);
  });
});
