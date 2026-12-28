import { createServer, type Server } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { env } from "../src/env";
import { scanBuffer } from "../src/lib/virus-scan";
import { newPhone, ok, q, signIn } from "./helpers";

// phase3plan.md section 5, Uploads: KYC files are scanned with ClamAV before they are stored (fails closed).
// A tiny stand-in for clamd: speaks INSTREAM and reports "FOUND" when the stream holds the EICAR test marker.

const MARKER = "EICAR-STANDARD-ANTIVIRUS-TEST-FILE";
let server: Server;
let port = 0;

beforeAll(async () => {
  server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    let header = false;
    let body = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!header) {
        const end = buf.indexOf(0);
        if (end < 0) return;
        expect(buf.subarray(0, end).toString()).toBe("zINSTREAM");
        header = true;
        buf = buf.subarray(end + 1);
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          sock.end(body.includes(MARKER) ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
          return;
        }
        if (buf.length < 4 + len) return;
        body = Buffer.concat([body, buf.subarray(4, 4 + len)]);
        buf = buf.subarray(4 + len);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  env.CLAMAV_HOST = undefined;
  env.CLAMAV_PORT = undefined;
  await new Promise((r) => server.close(r));
});

const pdf = (extra = "") => Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n${extra}\n%%EOF\n`, "latin1");

async function draftShopOwner(): Promise<{ token: string; sellerId: string }> {
  const phone = newPhone();
  const token = await signIn(phone);
  const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join("");
  await ok(
    "onboarding.saveBusiness",
    { legalName: "Lun Haokip", displayName: "Haokip Store", businessType: "individual", pan: `${letters}PH${phone.slice(-4)}K`, panHolderName: "Lun Haokip", acceptTerms: true, channel: "web" },
    token,
  );
  const [s] = await q<{ id: string }>(`select s.id from sellers s join users u on u.id = s.owner_user_id where u.phone_number = $1`, [phone]);
  return { token, sellerId: s!.id };
}

const upload = (token: string, file: Buffer) => {
  const form = new FormData();
  form.set("docType", "pan");
  form.set("file", new File([new Uint8Array(file)], "pan.pdf", { type: "application/pdf" }));
  return app.request("/upload/kyc", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
};

describe("KYC virus scan", () => {
  it("talks clamd's INSTREAM protocol", async () => {
    env.CLAMAV_HOST = "127.0.0.1";
    env.CLAMAV_PORT = String(port);
    expect(await scanBuffer(pdf())).toEqual({ status: "clean" });
    expect(await scanBuffer(Buffer.concat([Buffer.alloc(200_000, 1), pdf(MARKER)]))).toEqual({ status: "infected", signature: "Eicar-Test-Signature" });
  });

  it("stores a clean file, refuses an infected one, and refuses (doesn't store unscanned) when the scanner is down", async () => {
    env.CLAMAV_HOST = "127.0.0.1";
    env.CLAMAV_PORT = String(port);
    const { token, sellerId } = await draftShopOwner();
    const count = async () =>
      (await q<{ n: number }>(`select count(*)::int as n from seller_kyc_documents where seller_id = $1`, [sellerId]))[0]!.n;

    expect((await upload(token, pdf())).status).toBe(200);
    expect(await count()).toBe(1);

    const bad = await upload(token, pdf(MARKER));
    expect(bad.status).toBe(422);
    expect(((await bad.json()) as { message: string }).message).toContain("can't be accepted");
    expect(await count()).toBe(1);

    env.CLAMAV_PORT = "1"; // nothing listens there
    const down = await upload(token, pdf());
    expect(down.status).toBe(503);
    expect(await count()).toBe(1);
  });
});
