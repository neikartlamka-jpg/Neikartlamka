import { connect } from "node:net";
import { env } from "../env";

/**
 * Virus scan for KYC documents (phase3plan.md section 5, Uploads: "KYC files … scanned with ClamAV"), through a
 * clamd daemon's INSTREAM command over TCP (no library). On when CLAMAV_HOST is set; the production stack runs
 * clamd next to the API (infra/kamal/deploy.yml accessory). Photos are re-encoded by sharp anyway, so this matters
 * most for PDFs, which are stored as uploaded.
 *
 * Fails closed: if the scanner can't be reached, the upload is refused with "try again", never stored unscanned.
 */
export type ScanResult = { status: "clean" } | { status: "infected"; signature: string } | { status: "unavailable" };

export const virusScanEnabled = () => Boolean(env.CLAMAV_HOST);

const CHUNK = 64 * 1024;
const TIMEOUT_MS = 15_000;

export function scanBuffer(data: Buffer): Promise<ScanResult> {
  const host = env.CLAMAV_HOST;
  if (!host) return Promise.resolve({ status: "clean" });
  const port = Number(env.CLAMAV_PORT) || 3310;
  return new Promise((resolve) => {
    let reply = "";
    let done = false;
    const finish = (r: ScanResult) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(r);
    };
    const socket = connect({ host, port });
    socket.setTimeout(TIMEOUT_MS, () => finish({ status: "unavailable" }));
    socket.on("error", () => finish({ status: "unavailable" }));
    socket.on("data", (b) => {
      reply += b.toString("latin1");
      if (reply.includes("\0")) {
        // "stream: OK" or "stream: <Signature> FOUND"
        const line = reply.slice(0, reply.indexOf("\0")).trim();
        const found = /^stream: (.+) FOUND$/.exec(line);
        if (found) finish({ status: "infected", signature: found[1]!.slice(0, 120) });
        else if (/^stream: OK$/.test(line)) finish({ status: "clean" });
        else finish({ status: "unavailable" });
      }
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      for (let i = 0; i < data.length; i += CHUNK) {
        const part = data.subarray(i, i + CHUNK);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length);
        socket.write(len);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4));
    });
    socket.on("end", () => finish({ status: "unavailable" }));
  });
}
