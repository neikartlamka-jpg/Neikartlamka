/**
 * The new-order chime (SW2): an original two-note tone made with the Web Audio API, so there is no audio file to
 * download or license. Browsers only let a page make sound after the person has used it (clicked or typed), so
 * the audio is unlocked on the first such gesture; before that, play() quietly does nothing.
 */

type Ctx = AudioContext;
let ctx: Ctx | null = null;

function audio(): Ctx | null {
  if (typeof window === "undefined") return null;
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  return ctx;
}

/** Call from a click or key press: lets later chimes play while the tab is in the background. */
export function unlockChime(): void {
  const c = audio();
  if (c && c.state === "suspended") void c.resume().catch(() => undefined);
}

/** Unlocks on the first click or key press anywhere on the page. Returns a cleanup. */
export function unlockChimeOnFirstGesture(): () => void {
  const once = () => {
    unlockChime();
    off();
  };
  const off = () => {
    window.removeEventListener("pointerdown", once, true);
    window.removeEventListener("keydown", once, true);
  };
  window.addEventListener("pointerdown", once, true);
  window.addEventListener("keydown", once, true);
  return off;
}

/** One soft bell note: a sine with a quieter octave above it, a quick attack and a gentle fade. */
function note(c: Ctx, freq: number, at: number, length: number, peak: number) {
  for (const [mult, level] of [
    [1, 1],
    [2, 0.18],
  ] as const) {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq * mult, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak * level, at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(c.destination);
    osc.start(at);
    osc.stop(at + length + 0.05);
  }
}

/** Plays the chime: a rising pair of notes (G5 → C6), about two thirds of a second. */
export function playChime(): void {
  const c = audio();
  if (!c) return;
  const ring = () => {
    const t = c.currentTime + 0.02;
    note(c, 783.99, t, 0.45, 0.22);
    note(c, 1046.5, t + 0.16, 0.55, 0.2);
  };
  if (c.state === "running") ring();
  // Allowed once the page has been used; otherwise the browser keeps it silent.
  else
    void c
      .resume()
      .then(() => {
        if (c.state === "running") ring();
      })
      .catch(() => undefined);
}
