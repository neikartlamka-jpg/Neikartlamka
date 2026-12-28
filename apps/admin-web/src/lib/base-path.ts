/** The hidden admin path from next.config.ts (ADMIN_BASE_PATH), e.g. "/adminowner". */
export const BASE_PATH = process.env.NEXT_PUBLIC_ADMIN_BASE_PATH ?? "";

/**
 * For plain <a>, <img>, <iframe> and <form action> paths. next/link, the router and redirect() add the
 * base path themselves: don't use this with them.
 */
export const withBase = (path: string) =>
  path.startsWith("/") && !path.startsWith("//") ? `${BASE_PATH}${path}` : path;
