// Reads the sign-in code the API just "sent" from its development outbox (GET /dev/otp).
// Maestro runs this JavaScript on the computer running `maestro test`, not on the phone, so the
// API is reached at localhost by default (not 10.0.2.2). Override with `-e API_URL=http://host:4000`.
//
// In:  PHONE   (E.164, e.g. +919800000001), API_URL (optional)
// Out: output.otp (the 6-digit code)
var api = typeof API_URL !== "undefined" && API_URL ? String(API_URL) : "http://localhost:4000";
if (typeof PHONE === "undefined" || !PHONE) throw new Error("dev-otp.js needs PHONE");

var url = api.replace(/\/+$/, "") + "/dev/otp?phone=" + encodeURIComponent(PHONE);
var res = http.get(url);
if (!res.ok) {
  throw new Error("GET " + url + " answered " + res.status + ". Is the API running in development mode?");
}
var code = json(res.body).code;
if (!code) {
  throw new Error(
    "No sign-in code for " + PHONE + " in the dev outbox. Sending may have been rate-limited " +
      "(about 1 code a minute per number): wait a minute and run the flow again.",
  );
}
output.otp = String(code);
