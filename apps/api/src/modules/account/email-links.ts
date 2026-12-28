import type { Context } from "hono";
import { env } from "../../env";
import { MOBILE_APPS, type MobileApp } from "./mobile-auth";

/**
 * Where the confirm-email and reset-password links land when the request came from a phone app.
 *
 * The email may be opened on the phone (app installed) or on a laptop (no app), so the link can't point
 * straight at a custom scheme. It goes to this small page instead, which offers both:
 *  - "Open in the NEIKart app": toumun://reset-password?token=… (the app calls the reset API itself),
 *  - "Continue on the website": the existing web page, which works everywhere.
 * Better Auth checks the token first and appends it (or ?error=…) to this callback URL.
 */

export const appLinkFor = (app: MobileApp, kind: "verify" | "reset") => `${env.API_URL}/auth/mobile/open?app=${app}&to=${kind}`;

const TOKEN_RE = /^[A-Za-z0-9_-]{8,200}$/;

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function page(title: string, body: string, actions: { href: string; label: string; primary?: boolean }[]) {
  const buttons = actions
    .map((a) => `<a class="btn${a.primary ? " primary" : ""}" href="${esc(a.href)}">${esc(a.label)}</a>`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · NEIKart</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F5F6F5;color:#1A1D1F}
main{max-width:420px;margin:0 auto;padding:48px 20px;display:flex;flex-direction:column;gap:16px}
h1{font-size:24px;line-height:1.3;margin:0}p{margin:0;font-size:16px;line-height:1.5;color:#4A4F55}
.btn{display:flex;align-items:center;justify-content:center;min-height:48px;border-radius:6px;border:1px solid #C9CDD1;
background:#fff;color:#1A1D1F;font-weight:600;text-decoration:none;font-size:16px}
.btn.primary{background:#022A6D;border-color:#022A6D;color:#fff}.brand{font-weight:700;color:#022A6D;font-size:18px}
</style></head><body><main><div class="brand">NEIKart</div><h1>${esc(title)}</h1><p>${esc(body)}</p>${buttons}</main></body></html>`;
}

/** GET /auth/mobile/open?app=customer|seller&to=verify|reset[&token=…][&error=…] */
export function emailLinkLanding(c: Context): Response {
  const appRaw = c.req.query("app");
  const app: MobileApp | null = appRaw === "customer" || appRaw === "seller" ? appRaw : null;
  const to = c.req.query("to");
  if (!app || (to !== "verify" && to !== "reset")) return c.text("This link isn't valid.", 400);
  const scheme = MOBILE_APPS[app];
  const site = app === "seller" ? env.SELLER_WEB_URL : env.WEB_URL;
  const appName = app === "seller" ? "NEIKart Seller app" : "NEIKart app";
  const error = c.req.query("error");
  c.header("cache-control", "no-store");
  c.header("referrer-policy", "no-referrer");

  if (to === "verify") {
    if (error) {
      return c.html(
        page("This link has expired", "Sign in with your email and password in the app and we'll send you a fresh confirmation link.", [
          { href: `${scheme}://email`, label: `Open the ${appName}`, primary: true },
        ]),
      );
    }
    const web = app === "seller" ? `${site}/signin/email?verified=1` : `${site}/account/email?verified=1`;
    return c.html(
      page("Email confirmed", "Your email address is confirmed. Go back to the app and sign in with your email and password.", [
        { href: `${scheme}://email?verified=1`, label: `Open the ${appName}`, primary: true },
        { href: web, label: "Continue on the website" },
      ]),
    );
  }

  const token = c.req.query("token") ?? "";
  if (error || !TOKEN_RE.test(token)) {
    return c.html(
      page("This link has expired", "Reset links work once, for 1 hour. Ask for a new one from the sign-in screen.", [
        { href: `${scheme}://email`, label: `Open the ${appName}`, primary: true },
      ]),
    );
  }
  const web = app === "seller" ? `${site}/reset-password?token=${token}` : `${site}/account/reset-password?token=${token}`;
  return c.html(
    page("Choose a new password", "Open the app to set your new password, or do it on the website if you're on a computer.", [
      { href: `${scheme}://reset-password?token=${token}`, label: `Open the ${appName}`, primary: true },
      { href: web, label: "Continue on the website" },
    ]),
  );
}
