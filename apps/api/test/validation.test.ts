import { beforeAll, describe, expect, it } from "vitest";
import { expectError, newCustomer, RIDER_PHONE, rpc, shop, signIn, type Customer, type Shop } from "./helpers";
import { procedurePaths } from "./procedures";
import { SAMPLE_INPUT } from "./samples";

const ALL = procedurePaths();
const ID = "018f4e2a-7c1b-7000-8000-000000000001";

describe("unknown keys are rejected on every procedure", () => {
  it("every procedure has a sample input to mutate", () => {
    expect(ALL.filter((p) => !(p in SAMPLE_INPUT)), "add these to test/samples.ts").toEqual([]);
  });

  it.each(ALL)("%s refuses an extra top-level key", async (p) => {
    const sample = SAMPLE_INPUT[p];
    expect(sample, `no sample input for ${p}`).toBeDefined();
    const r = await rpc(p, { ...(sample as object), __unexpected: "x" });
    expectError(r, "BAD_REQUEST");
    expect(r.message).toBe("Input validation failed");
  });

  it.each(ALL)("%s refuses a non-object input", async (p) => {
    for (const bad of [null, "text", 5, []]) expectError(await rpc(p, bad), "BAD_REQUEST");
  });
});

describe("field formats", () => {
  let customer: Customer;
  let seller: Shop;
  let rider: string;

  beforeAll(async () => {
    customer = await newCustomer();
    seller = await shop(108);
    rider = await signIn(RIDER_PHONE);
  });

  const line = { variantId: ID, qty: 1 };
  const placeInput = { lines: [line], paymentMethod: "cod", addressId: ID, idempotencyKey: "sample-key-0123456789" };
  const address = { name: "Test Name", phone: "+919876543210", line1: "House 1", landmark: "Near the church", localityId: ID };
  const variant = { variantId: ID, pricePaise: 1000, mrpPaise: 1000, onHand: 1, isActive: true };

  const cases: [string, string, unknown, "customer" | "seller" | "rider" | "guest"][] = [
    // Phone numbers
    ["phone without +91", "account.addAddress", { ...address, phone: "9876543210" }, "customer"],
    ["phone starting with 5", "account.addAddress", { ...address, phone: "+915876543210" }, "customer"],
    ["phone too long", "account.addAddress", { ...address, phone: "+9198765432100" }, "customer"],
    ["foreign phone", "account.addAddress", { ...address, phone: "+15551234567" }, "customer"],
    ["locality id that is not a uuid", "account.addAddress", { ...address, localityId: "1; drop table users" }, "customer"],
    ["one-letter name", "account.addAddress", { ...address, name: "A" }, "customer"],
    ["address line over 120 chars", "account.addAddress", { ...address, line1: "x".repeat(121) }, "customer"],
    ["blank name", "account.updateName", { name: "   " }, "customer"],
    ["name over 60 chars", "account.updateName", { name: "x".repeat(61) }, "customer"],
    // Pincodes
    ["5-digit pincode", "location.resolvePincode", { pincode: "79500" }, "guest"],
    ["7-digit pincode", "location.resolvePincode", { pincode: "7950066" }, "guest"],
    ["pincode starting with 0", "location.resolvePincode", { pincode: "095006" }, "guest"],
    ["pincode with letters", "location.resolvePincode", { pincode: "79A006" }, "guest"],
    ["numeric pincode", "location.resolvePincode", { pincode: 795006 }, "guest"],
    // Quantities and cart shape
    ["quantity 0", "checkout.quote", { lines: [{ ...line, qty: 0 }] }, "guest"],
    ["quantity 11", "checkout.quote", { lines: [{ ...line, qty: 11 }] }, "guest"],
    ["negative quantity", "checkout.quote", { lines: [{ ...line, qty: -1 }] }, "guest"],
    ["fractional quantity", "checkout.quote", { lines: [{ ...line, qty: 1.5 }] }, "guest"],
    ["quantity as text", "checkout.quote", { lines: [{ ...line, qty: "2" }] }, "guest"],
    ["empty cart", "checkout.quote", { lines: [] }, "guest"],
    ["51 lines", "checkout.quote", { lines: Array.from({ length: 51 }, () => line) }, "guest"],
    ["variant id that is not a uuid", "checkout.quote", { lines: [{ variantId: "abc", qty: 1 }] }, "guest"],
    ["a price on a cart line", "checkout.quote", { lines: [{ ...line, unitPricePaise: 1 }] }, "guest"],
    ["unknown payment method", "checkout.quote", { lines: [line], paymentMethod: "wallet" }, "guest"],
    ["coupon over 20 chars", "checkout.quote", { lines: [line], couponCode: "X".repeat(21) }, "guest"],
    ["latitude out of range", "checkout.quote", { lines: [line], point: { lng: 93.7, lat: 124 } }, "guest"],
    ["quantity 11 at place", "checkout.place", { ...placeInput, lines: [{ ...line, qty: 11 }] }, "customer"],
    ["a price on a line at place", "checkout.place", { ...placeInput, lines: [{ ...line, pricePaise: 1 }] }, "customer"],
    ["a total at place", "checkout.place", { ...placeInput, totalPaise: 100 }, "customer"],
    ["short idempotency key", "checkout.place", { ...placeInput, idempotencyKey: "short" }, "customer"],
    ["65-char idempotency key", "checkout.place", { ...placeInput, idempotencyKey: "k".repeat(65) }, "customer"],
    ["missing payment method at place", "checkout.place", { ...placeInput, paymentMethod: undefined }, "customer"],
    ["missing address at place", "checkout.place", { ...placeInput, addressId: undefined }, "customer"],
    ["unknown simulator outcome", "checkout.simulatePayment", { orderId: ID, outcome: "maybe" }, "customer"],
    ["order id that is not a uuid", "orders.get", { id: "1" }, "customer"],
    ["cancel reason under 3 chars", "orders.cancel", { sellerOrderId: ID, reason: "no" }, "customer"],
    ["cancel reason over 200 chars", "orders.cancel", { sellerOrderId: ID, reason: "x".repeat(201) }, "customer"],
    // Seller
    ["unknown order tab", "seller.orders", { tab: "everything" }, "seller"],
    ["unknown order action", "seller.orderAction", { id: ID, action: "deliver" }, "seller"],
    ["price above MRP", "seller.updateVariant", { ...variant, pricePaise: 2000 }, "seller"],
    ["price under ₹1", "seller.updateVariant", { ...variant, pricePaise: 99, mrpPaise: 99 }, "seller"],
    ["negative stock", "seller.updateVariant", { ...variant, onHand: -1 }, "seller"],
    ["stock over 100000", "seller.updateVariant", { ...variant, onHand: 100_001 }, "seller"],
    ["fractional price", "seller.updateVariant", { ...variant, pricePaise: 999.5 }, "seller"],
    ["search over 80 chars", "seller.products", { q: "x".repeat(81) }, "seller"],
    ["product with no photo", "seller.createProduct", { title: "Test product", categoryId: ID, pricePaise: 1000, mrpPaise: 1000, onHand: 1, imageKeys: [] }, "seller"],
    ["photo key outside the upload folder", "seller.createProduct", { title: "Test product", categoryId: ID, pricePaise: 1000, mrpPaise: 1000, onHand: 1, imageKeys: ["../../etc/passwd"] }, "seller"],
    ["2-letter product title", "seller.createProduct", { title: "ab", categoryId: ID, pricePaise: 1000, mrpPaise: 1000, onHand: 1, imageKeys: [`u/${ID}`] }, "seller"],
    // Rider
    ["3-digit delivery code", "rider.deliver", { sellerOrderId: ID, otp: "123" }, "rider"],
    ["5-digit delivery code", "rider.deliver", { sellerOrderId: ID, otp: "12345" }, "rider"],
    ["delivery code with letters", "rider.deliver", { sellerOrderId: ID, otp: "12a4" }, "rider"],
    ["failure reason under 3 chars", "rider.fail", { sellerOrderId: ID, reason: "x" }, "rider"],
    // Catalogue
    ["page size 49", "catalog.search", { q: "rice", limit: 49 }, "guest"],
    ["unknown sort", "catalog.search", { q: "rice", sort: "cheapest" }, "guest"],
    ["unknown filter key", "catalog.search", { q: "rice", filters: { sellerId: ID } }, "guest"],
    ["category path 5 deep", "catalog.category", { path: ["a", "b", "c", "d", "e"] }, "guest"],
    ["page slug with a slash", "content.page", { slug: "../terms" }, "guest"],
  ];

  it.each(cases)("%s → %s is refused", async (_name, path, input, as) => {
    const token = as === "customer" ? customer.token : as === "seller" ? seller.token : as === "rider" ? rider : null;
    const r = await rpc(path, input, token);
    expectError(r, "BAD_REQUEST");
    expect(r.message).toBe("Input validation failed");
  });

  it("a body that is not JSON is refused, not a server error", async () => {
    const r = await rpc("checkout.quote", null, null, "{not json");
    expect(r.status).toBe(400);
  });

  it("SQL-looking text in a search box is treated as text", async () => {
    const r = await rpc<{ page: { items: unknown[] } }>("catalog.search", { q: "'; drop table products; --" });
    expect(r.status).toBe(200);
    const again = await rpc<{ page: { total: number } }>("catalog.search", { q: "" });
    expect(again.body.page.total).toBeGreaterThan(0);
  });

  it("a seller's product search treats % and _ literally", async () => {
    const all = await rpc<unknown[]>("seller.products", {}, seller.token);
    const wild = await rpc<unknown[]>("seller.products", { q: "%" }, seller.token);
    expect(all.body.length).toBeGreaterThan(0);
    expect(wild.body).toEqual([]);
  });
});
