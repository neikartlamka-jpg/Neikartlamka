import { ta } from "@toumun/i18n/admin";

/** Channel names for the Notifications page. Server and client safe. */
export type ChannelKey = "inapp" | "push" | "email" | "sms" | "whatsapp";

export const channelName = (c: string) =>
  ({
    inapp: ta("admin.notifications.channel.inapp"),
    push: ta("admin.notifications.channel.push"),
    email: ta("admin.notifications.channel.email"),
    sms: ta("admin.notifications.channel.sms"),
    whatsapp: ta("admin.notifications.channel.whatsapp"),
  })[c] ?? c;
