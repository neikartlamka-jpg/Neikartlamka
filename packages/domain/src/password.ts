/**
 * Password rules for email + password accounts (phase3plan.md section 10 "Email + password", NIST SP 800-63B):
 * at least 10 characters, no composition rules, and never a password that is known from breaches or is
 * obviously guessable for this person. Shared by the API (which enforces it) and the websites and apps (which
 * show the same message before sending).
 */

export const MIN_PASSWORD_LENGTH = 10;

/** The most common passwords in public breach corpora (lower case, letters and digits only). */
const COMMON = new Set(
  `123456 123456789 12345678 password qwerty 12345 1234567 111111 1234567890 123123 abc123 1234 password1
iloveyou 1q2w3e4r 000000 qwerty123 zaq12wsx dragon sunshine princess letmein 654321 monkey 27653 1qaz2wsx
123321 qwertyuiop superman asdfghjkl asdfgh 666666 121212 987654321 football baseball welcome welcome1 admin
admin123 login master hello freedom whatever qazwsx trustno1 starwars passw0rd password123 shadow michael
jennifer ashley charlie donald batman access mustang flower hottie loveme zxcvbnm zxcvbn 7777777 888888
11111111 112233 secret summer winter spring autumn india india123 bharat indian kolkata delhi mumbai
chennai bangalore manipur imphal lamka churachandpur sachin cricket ganesh krishna shiva jaishriram omsairam
iloveu love lovely lover samsung nokia apple google facebook whatsapp instagram computer internet
changeme default test test123 testing guest user user123 temp temp123 pass pass123 pass1234 abcd1234
abcdef abcdefg abcdefgh aaaaaa aaaaaaaa qwerty1 qwerty12 q1w2e3r4 q1w2e3r4t5 1q2w3e 1qaz2wsx3edc
asdf1234 zxcv1234 147258369 159753 1234qwer qwer1234 michael1 jordan23 killer soccer hockey ranger
buster thomas tigger robert daniel andrew joshua jessica hannah family friends god jesus christ blessed
neikart toumun toumunbazaar shop shopping market bazaar seller customer`
    .split(/\s+/)
    .filter(Boolean),
);

const SEQUENCES = ["0123456789", "1234567890", "9876543210", "abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

export interface PasswordContext {
  email?: string | null;
  name?: string | null;
  phone?: string | null;
}

/**
 * Null when the password is acceptable, otherwise one plain sentence for the person. Checks only what is cheap and
 * certain: length, known passwords (with common decorations stripped), one repeated character, keyboard or number
 * runs, and the person's own email name, name or phone number.
 */
export function passwordProblem(password: string, who: PasswordContext = {}): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Use at least ${MIN_PASSWORD_LENGTH} characters. A short phrase is easiest to remember.`;
  const lower = password.toLowerCase();
  const letters = lower.replace(/[^a-z0-9]/g, "");
  const core = letters.replace(/\d+$/, "").replace(/^\d+/, "");
  const guessable = "This password is too easy to guess. Try a few unrelated words together.";
  if (COMMON.has(letters) || (core.length >= 4 && COMMON.has(core))) return guessable;
  if (/^(.)\1+$/.test(letters) || new Set(letters).size <= 2) return guessable;
  if (letters.length >= 6 && SEQUENCES.some((s) => s.includes(letters))) return guessable;
  const own = [
    who.email?.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, ""),
    who.name?.toLowerCase().replace(/[^a-z0-9]/g, ""),
    who.phone?.replace(/\D/g, "").slice(-10),
  ].filter((x): x is string => Boolean(x && x.length >= 4));
  if (own.some((x) => letters === x || core === x || (x.length >= 6 && letters.includes(x))))
    return "Don't use your name, email or phone number in your password.";
  return null;
}
