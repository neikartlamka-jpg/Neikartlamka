/*
 * NEIKart Admin service worker: browser push for sale alerts (AD1). Served from the panel's hidden base path
 * (e.g. /adminowner/sw.js) with that path as its scope, so it never touches the shop or seller sites.
 * It only shows notifications and opens the panel when one is clicked: no caching, no fetch handling.
 */

const scope = () => self.registration.scope; // e.g. https://admin.example.in/adminowner/

/** Only a path inside the panel may be opened (never another site). */
function panelUrl(href) {
  const path =
    typeof href === "string" && href.startsWith("/") && !href.startsWith("//") ? href : "/";
  return new URL(path.slice(1), scope()).href;
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "NEIKart Admin";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      icon: new URL("brand/mark-192.webp", scope()).href,
      badge: new URL("brand/mark-96.webp", scope()).href,
      data: { url: panelUrl(data.href) },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || scope();
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = open.find((c) => c.url.startsWith(scope()));
      if (tab) {
        await tab.focus();
        if ("navigate" in tab) await tab.navigate(url).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
