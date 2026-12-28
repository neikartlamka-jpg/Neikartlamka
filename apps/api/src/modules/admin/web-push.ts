import { badRequest, os, requireStaff } from "../../orpc";
import {
  isPushServiceUrl,
  removeWebPushSubscription,
  saveWebPushSubscription,
  webPushPublicKey,
} from "../../lib/web-push";

/** Admin panel browser push (AD1): Settings → Push alerts. The panel hides the control when the key is null. */
const webPushKey = os.admin.webPushKey
  .use(requireStaff())
  .handler(async () => ({ publicKey: webPushPublicKey() }));

const webPushSubscribe = os.admin.webPushSubscribe
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    if (!webPushPublicKey()) throw badRequest("Push alerts aren't set up on the server yet.");
    // Only a browser's own push service is ever called with these (never an address someone typed in).
    if (!isPushServiceUrl(input.endpoint))
      throw badRequest(
        "This browser's push service isn't supported. Try Chrome, Edge, Firefox or Safari.",
      );
    await saveWebPushSubscription(context.db, context.user.id, {
      endpoint: input.endpoint,
      keys: input.keys,
    });
    return { ok: true as const };
  });

const webPushUnsubscribe = os.admin.webPushUnsubscribe
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    await removeWebPushSubscription(context.db, context.user.id, input.endpoint);
    return { ok: true as const };
  });

export const adminWebPushRouter = { webPushKey, webPushSubscribe, webPushUnsubscribe };
