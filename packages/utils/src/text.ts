export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

export const isPincode = (value: string): boolean => /^[1-9]\d{5}$/.test(value);

/** "Lalmuanpuii's Store" → "LS" for avatar fallbacks. */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

export function pluralize(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Human order number: TB-261217-4F7K (date + 4 unambiguous characters). */
export function orderNumber(date: Date, random: () => number = Math.random): string {
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "2-digit", month: "2-digit", day: "2-digit" })
    .format(date)
    .replace(/-/g, "");
  const tail = Array.from({ length: 4 }, () => alphabet[Math.floor(random() * alphabet.length)]).join("");
  return `TB-${ymd}-${tail}`;
}
