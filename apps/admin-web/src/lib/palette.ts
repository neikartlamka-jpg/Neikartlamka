/** Event the command palette listens for (components/command.tsx). */
export const PALETTE_EVENT = "tb-palette";

/** Opens the command palette, optionally with text already typed. */
export function openPalette(q = "") {
  window.dispatchEvent(new CustomEvent<string>(PALETTE_EVENT, { detail: q }));
}

/** Event the keyboard-shortcuts dialog listens for. */
export const SHORTCUTS_EVENT = "tb-shortcuts";
export const openShortcuts = () => window.dispatchEvent(new Event(SHORTCUTS_EVENT));
