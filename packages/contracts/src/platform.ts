import { oc } from "@orpc/contract";
import { z } from "zod";

/**
 * Public platform config the website and the apps read at start-up (phase2plan.md 4.15): whether this app must
 * update, the maintenance banner, and every feature flag's answer for the caller. No sign-in needed; when signed in,
 * flags use the account's roles and id.
 */

export const PlatformConfigInput = z
  .object({
    app: z.enum(["customer", "seller", "rider", "web", "seller-web"]),
    platform: z.enum(["web", "ios", "android"]),
    /** The app's version ("1.4.2"); none on the web. */
    version: z.string().trim().max(20).regex(/^[\d.]*$/).optional(),
    /** The delivery locality the person picked, for locality flags. */
    locality: z.string().trim().max(80).optional(),
    /** A guest's stable device id, for percentage flags. */
    deviceId: z.string().trim().max(80).regex(/^[\w-]*$/).optional(),
  })
  .strict();
export type PlatformConfigInput = z.infer<typeof PlatformConfigInput>;

export const PlatformConfig = z.object({
  update: z.object({
    /** True when this app is older than the minimum: show the "Update the app" screen and nothing else. */
    required: z.boolean(),
    minVersion: z.string().nullable(),
    storeUrl: z.string().nullable(),
  }),
  maintenance: z.object({ on: z.boolean(), message: z.string() }),
  flags: z.record(z.string(), z.boolean()),
});
export type PlatformConfig = z.infer<typeof PlatformConfig>;

export const platformContract = {
  config: oc.input(PlatformConfigInput).output(PlatformConfig),
};
