/**
 * Prints the hash to put in ADMIN_PASSWORD_HASH. The password is read from stdin when piped
 * (`printf '%s' 'the password' | pnpm --filter @toumun/api admin:hash`) or typed at a hidden prompt.
 * Same scrypt hashing Better Auth uses for its own email/password accounts.
 */
import { hashPassword } from "better-auth/crypto";

async function readHidden(prompt: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let value = "";
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.off("data", onData);
        stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        process.exit(130);
      } else if (ch === "\u007f") {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readStdin(): Promise<string> {
  let s = "";
  for await (const chunk of process.stdin) s += String(chunk);
  return s.replace(/\r?\n$/, "");
}

const password = process.stdin.isTTY
  ? await readHidden("Admin password (hidden): ")
  : await readStdin();
if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}
if (process.stdin.isTTY && (await readHidden("Type it again: ")) !== password) {
  console.error("The two passwords don't match.");
  process.exit(1);
}
process.stdout.write(`${await hashPassword(password)}\n`);
