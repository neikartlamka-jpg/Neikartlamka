import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/** tailwind-merge that knows our custom type scale and colour names. */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["micro", "caption", "body-sm", "body", "price", "h3", "h2", "h1", "display", "hero"],
      color: [
        "canvas", "surface", "sunken", "ink", "ink-2", "ink-3", "disabled", "line", "control",
        "navy", "navy-pressed", "navy-subtle", "success", "success-subtle", "danger", "danger-subtle",
        "warning", "warning-subtle", "info", "info-subtle", "thread", "thread-subtle", "loom", "live", "white",
      ],
      radius: ["xs", "sm", "md", "lg", "full"],
      shadow: ["e1", "e2", "e3", "lift"],
    },
  },
});

export const cn = (...inputs: ClassValue[]): string => twMerge(clsx(inputs));
