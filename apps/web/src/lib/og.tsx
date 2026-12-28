import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { cache } from "react";

/** Social-card size (Open Graph and X). */
export const OG_SIZE = { width: 1200, height: 630 };
export const NAVY = "#022a6d";

/** The wordmark as a data URL (read once per server process). */
export const logoDataUrl = cache(async () => {
  const buf = await readFile(path.join(process.cwd(), "public/brand/logo.png"));
  return `data:image/png;base64,${buf.toString("base64")}`;
});

/**
 * A product or shop photo for the card. Our media service serves WebP/AVIF, which the card renderer can't
 * draw, so we only use a photo when a PNG/JPEG is available and otherwise fall back to text.
 */
export async function photoDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/^image\/(png|jpeg)$/.test(type)) return null;
    return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString("base64")}`;
  } catch {
    return null;
  }
}

/** The shared card: white panel with the wordmark, a headline, a line under it, on a navy band. */
export function OgCard({
  logo,
  eyebrow,
  title,
  detail,
  photo,
}: {
  logo: string;
  eyebrow: string;
  title: string;
  detail?: string | null;
  photo?: string | null;
}) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: NAVY,
        padding: 40,
      }}
    >
      <div
        style={{
          flex: 1,
          display: "flex",
          background: "#ffffff",
          borderRadius: 24,
          padding: 56,
          gap: 48,
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- rendered to PNG by next/og */}
          <img src={logo} width={264} height={96} alt="" />
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ fontSize: 28, color: "#4a5568", display: "flex" }}>{eyebrow}</div>
            <div
              style={{
                fontSize: title.length > 48 ? 52 : 64,
                fontWeight: 700,
                color: "#111827",
                lineHeight: 1.1,
                display: "flex",
              }}
            >
              {title.length > 90 ? `${title.slice(0, 88)}…` : title}
            </div>
            {detail ? (
              <div style={{ fontSize: 32, color: NAVY, fontWeight: 600, display: "flex" }}>
                {detail}
              </div>
            ) : null}
          </div>
        </div>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- rendered to PNG by next/og
          <img
            src={photo}
            width={420}
            height={420}
            alt=""
            style={{ borderRadius: 16, objectFit: "cover", alignSelf: "center" }}
          />
        ) : null}
      </div>
    </div>
  );
}
