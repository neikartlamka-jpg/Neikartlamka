// Writes assets/sounds/new_order.wav: the seller app's new-order ringtone (SAP1).
// Original and license-free: synthesised here from sine partials, no recorded or downloaded audio.
// Run from apps/seller-app: `node scripts/make-new-order-sound.mjs`. The output is committed; re-run only to change it.
//
// Shape: two bursts of three rising bell notes (C6, E6, G6), then a short rest, 2 s in all. Short enough for an
// iOS notification sound (< 30 s) and loops cleanly in the app (src/lib/new-order-ring.ts). 16-bit PCM mono,
// 22.05 kHz, peak at -1 dBFS: phone speakers are loudest around 1–3 kHz, where these notes and partials sit.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RATE = 22050;
const SECONDS = 2;
const NOTE = 0.16;
const PEAK = 0.89;
const NOTES = [1046.5, 1318.51, 1567.98];
// Partials (multiple of the note, level): a bright bell, not a pure beep.
const PARTIALS = [
  [1, 1],
  [2, 0.45],
  [3, 0.2],
  [4.2, 0.08],
];

const samples = new Float64Array(RATE * SECONDS);
const starts = [0, 1, 2, 4, 5, 6].map((step, i) => ({ at: step * NOTE, freq: NOTES[i % 3] }));
for (const { at, freq } of starts) {
  const first = Math.round(at * RATE);
  const length = Math.round(0.42 * RATE);
  for (let n = 0; n < length && first + n < samples.length; n++) {
    const t = n / RATE;
    const attack = Math.min(1, t / 0.004); // 4 ms fade-in: no click
    const decay = Math.exp(-t * 9);
    let v = 0;
    for (const [mult, level] of PARTIALS) v += level * Math.sin(2 * Math.PI * freq * mult * t);
    samples[first + n] += v * attack * decay;
  }
}
// 20 ms fade-out so the loop point is silent.
const tail = Math.round(0.02 * RATE);
for (let n = 0; n < tail; n++) samples[samples.length - 1 - n] *= n / tail;

const max = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
const data = Buffer.alloc(samples.length * 2);
samples.forEach((v, i) => data.writeInt16LE(Math.round((v / max) * PEAK * 32767), i * 2));

const header = Buffer.alloc(44);
header.write("RIFF", 0, "ascii");
header.writeUInt32LE(36 + data.length, 4);
header.write("WAVE", 8, "ascii");
header.write("fmt ", 12, "ascii");
header.writeUInt32LE(16, 16); // PCM chunk size
header.writeUInt16LE(1, 20); // PCM
header.writeUInt16LE(1, 22); // mono
header.writeUInt32LE(RATE, 24);
header.writeUInt32LE(RATE * 2, 28); // byte rate
header.writeUInt16LE(2, 32); // block align
header.writeUInt16LE(16, 34); // bits per sample
header.write("data", 36, "ascii");
header.writeUInt32LE(data.length, 40);

const out = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "assets",
  "sounds",
  "new_order.wav",
);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, Buffer.concat([header, data]));
console.info(`Wrote ${out} (${SECONDS} s, ${Math.round((44 + data.length) / 1024)} KB)`);
