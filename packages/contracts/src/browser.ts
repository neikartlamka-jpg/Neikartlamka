import { config } from "zod/v4/core";

/**
 * Browser start-up for the web apps (imported from each app's instrumentation-client.ts).
 *
 * Zod speeds up object checks by compiling them with `new Function`. Our content security policy forbids
 * eval, so the browser blocks the probe and logs a security-policy violation on every page that checks
 * data. `jitless` skips the probe and the compiler; checks stay identical, just interpreted. The API keeps
 * the fast path: this file only runs in browsers.
 */
config({ jitless: true });
