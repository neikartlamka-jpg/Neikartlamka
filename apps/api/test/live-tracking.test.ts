import { afterAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { stopListening } from "../src/lib/order-events";
import { openStreamCount } from "../src/modules/orders/events";
import { expectBooksAndStockConsistent, newCustomer, ok, place, shop, type Customer, type Placed } from "./helpers";

/** Reads Server-Sent Events from an in-process response, one event at a time. */
class SseReader {
  private buf = "";
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly dec = new TextDecoder();
  raw = "";

  constructor(res: Response) {
    if (!res.body) throw new Error("No stream body");
    this.reader = res.body.getReader();
  }

  /** Next event whose name is `name` (skipping heartbeats and other events). */
  async next(name: string, timeoutMs = 8_000): Promise<{ event: string; data: string }> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      let cut: number;
      while ((cut = this.buf.indexOf("\n\n")) !== -1) {
        const block = this.buf.slice(0, cut);
        this.buf = this.buf.slice(cut + 2);
        const lines = block.split("\n");
        const event = lines.find((l) => l.startsWith("event: "))?.slice(7) ?? "message";
        const data = lines.filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
        if (event === name) return { event, data };
      }
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`No "${name}" event within ${timeoutMs} ms. Got: ${this.raw}`);
      const chunk = await Promise.race([
        this.reader.read(),
        new Promise<"timeout">((r) => setTimeout(() => r("timeout"), left)),
      ]);
      if (chunk === "timeout") continue;
      if (chunk.done) throw new Error(`Stream ended before "${name}". Got: ${this.raw}`);
      const text = this.dec.decode(chunk.value, { stream: true });
      this.raw += text;
      this.buf += text;
    }
  }

  async close() {
    await this.reader.cancel().catch(() => undefined);
  }
}

const open = (path: string, token?: string) =>
  app.request(path, { headers: { accept: "text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) } });

describe("live order tracking (SSE)", () => {
  let owner: Customer;
  let other: Customer;
  let order: Placed;
  let s: Awaited<ReturnType<typeof shop>>;

  afterAll(async () => {
    await expectBooksAndStockConsistent();
    stopListening();
  });

  it("only the order's own customer can open its stream", async () => {
    s = await shop(101);
    owner = await newCustomer();
    other = await newCustomer();
    const v = [...s.variants].sort((a, b) => b.available - a.available)[0]!;
    order = await place(owner, [{ variantId: v.id, qty: 1 }], "cod");

    expect((await open(`/orders/${order.orderId}/events`)).status).toBe(401);
    expect((await open(`/orders/${order.orderId}/events`, other.token)).status).toBe(403);
    expect((await open(`/orders/00000000-0000-4000-8000-000000000000/events`, owner.token)).status).toBe(404);
    expect((await open(`/orders/not-a-uuid/events`, owner.token)).status).toBe(404);
  });

  it("delivers a status change to the owner as it happens, and cleans up on disconnect", async () => {
    const before = openStreamCount();
    const res = await open(`/orders/${order.orderId}/events`, owner.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const sse = new SseReader(res);
    await sse.next("ready");
    expect(openStreamCount()).toBe(before + 1);

    const so = order.sellerOrderIds[0]!;
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    const e = JSON.parse((await sse.next("status")).data) as Record<string, unknown>;
    expect(e).toMatchObject({ sellerOrderId: so, status: "accepted", step: "accepted" });
    expect(typeof e.statusLabel).toBe("string");

    await sse.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(openStreamCount()).toBe(before);
  });

  it("limits open streams per customer", async () => {
    const readers: SseReader[] = [];
    try {
      for (let i = 0; i < 4; i++) {
        const r = await open(`/orders/${order.orderId}/events`, owner.token);
        expect(r.status).toBe(200);
        const sse = new SseReader(r);
        await sse.next("ready");
        readers.push(sse);
      }
      expect((await open(`/orders/${order.orderId}/events`, owner.token)).status).toBe(429);
    } finally {
      for (const r of readers) await r.close();
    }
  });

  it("the guest tracking stream sends status only: no name, phone or address", async () => {
    const view = await ok<{ trackToken: string | null; address: { name: string; phone: string; line1: string; landmark: string | null } }>(
      "orders.get",
      { id: order.orderId },
      owner.token,
    );
    expect(view.trackToken).toBeTruthy();
    expect((await open(`/track/${"x".repeat(20)}/events`)).status).toBe(404);

    const sse = new SseReader(await open(`/track/${view.trackToken}/events`));
    await sse.next("ready");
    await ok("seller.orderAction", { id: order.sellerOrderIds[0], action: "pack" }, s.token);
    const e = JSON.parse((await sse.next("status")).data) as Record<string, unknown>;
    await sse.close();

    expect(Object.keys(e).sort()).toEqual(["at", "status", "statusLabel", "step", "subOrderNo"]);
    expect(e.status).toBe("packed");
    for (const secret of [owner.phone, owner.phone.slice(-10), view.address.name, view.address.line1, view.address.landmark ?? "", order.sellerOrderIds[0]!, order.orderId]) {
      expect(sse.raw).not.toContain(secret);
    }
  });

  it("a change that rolls back is never sent", async () => {
    const sse = new SseReader(await open(`/orders/${order.orderId}/events`, owner.token));
    await sse.next("ready");
    // Packed → accepted is not a legal move for the shop: the transaction fails and nothing is published.
    const bad = await app.request("/rpc/seller/orderAction", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${s.token}` },
      body: JSON.stringify({ json: { id: order.sellerOrderIds[0], action: "accept" } }),
    });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    await ok("seller.orderAction", { id: order.sellerOrderIds[0], action: "ready" }, s.token);
    const e = JSON.parse((await sse.next("status")).data) as { status: string };
    expect(e.status).toBe("ready_for_pickup");
    await sse.close();
  });
});
