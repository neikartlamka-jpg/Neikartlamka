import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { shop } from "./helpers";

/** Product photo uploads keep a JPEG card rendition so next/og social cards can show the photo. */
describe("product photo renditions", () => {
  it("saves WebP sizes plus an 800 px JPEG without metadata", async () => {
    const s = await shop(103);
    const img = await sharp({
      create: { width: 900, height: 700, channels: 3, background: "#022A6D" },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: "secret-location" } } })
      .toBuffer();
    const form = new FormData();
    form.set("file", new File([new Uint8Array(img)], "photo.jpg", { type: "image/jpeg" }));
    const r = await app.request("/upload/image", {
      method: "POST",
      headers: { authorization: `Bearer ${s.token}` },
      body: form,
    });
    expect(r.status, await r.clone().text()).toBe(200);
    const { key } = (await r.json()) as { key: string };

    const jpg = await app.request(`/media/${key}/800.jpg`);
    expect(jpg.status).toBe(200);
    expect(jpg.headers.get("content-type")).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(await jpg.arrayBuffer())).metadata();
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(800);
    expect(meta.exif).toBeUndefined();

    expect((await app.request(`/media/${key}/400.webp`)).status).toBe(200);
  });
});

// phase3plan.md section 5 "Uploads": the server reads every file as an image, whatever its name or type says, and
// stores only its own re-encoded copies, so nothing hidden in an upload is ever served.
describe("upload content checks", () => {
  const send = async (token: string, bytes: Uint8Array, name: string, type: string) => {
    const form = new FormData();
    form.set("file", new File([bytes], name, { type }));
    return app.request("/upload/image", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
  };
  const text = (s: string) => new TextEncoder().encode(s);

  it("refuses files that only claim to be photos: HTML, SVG with script, PDF, a GIF", async () => {
    const s = await shop(103);
    const gif = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#ffffff" } }).gif().toBuffer();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><script>alert(1)</script><rect width="800" height="800"/></svg>';
    for (const [bytes, name] of [
      [text("<!doctype html><script>alert(1)</script>"), "photo.jpg"],
      [text(svg), "photo.png"],
      [text("%PDF-1.7\n1 0 obj<<>>endobj\n"), "photo.webp"],
      [new Uint8Array(gif), "photo.jpg"],
    ] as const) {
      const r = await send(s.token, bytes, name, "image/jpeg");
      expect(r.status, `${name}: ${await r.clone().text()}`).toBe(415);
    }
  });

  it("a real photo with a script appended is stored re-encoded: the hidden part is gone", async () => {
    const s = await shop(103);
    const img = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#FF6702" } }).jpeg().toBuffer();
    const payload = "<script>alert('polyglot')</script>";
    const r = await send(s.token, new Uint8Array(Buffer.concat([img, Buffer.from(payload)])), "photo.jpg", "image/jpeg");
    expect(r.status, await r.clone().text()).toBe(200);
    const { key } = (await r.json()) as { key: string };
    let checked = 0;
    for (const rendition of ["800.jpg", "400.webp", "1600.webp"]) {
      const res = await app.request(`/media/${key}/${rendition}`);
      if (res.status !== 200) continue;
      checked++;
      expect(Buffer.from(await res.arrayBuffer()).includes(Buffer.from("polyglot")), rendition).toBe(false);
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });
});

