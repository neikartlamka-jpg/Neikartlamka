/**
 * After signing out: tell the browser to drop this site's cached pages and stored data (phase3plan.md section 5,
 * "Clear-Site-Data on sign-out"), then go to the sign-in page. Cookies are not in the list: the session cookie
 * belongs to the API and is already removed by the sign-out call, and clearing cookies here would also sign the
 * person out of the shop site on the same domain.
 */
export function GET(request: Request) {
  const base = process.env.NEXT_PUBLIC_ADMIN_BASE_PATH ?? "";
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL(`${base}/signin`, request.url).toString(),
      "Clear-Site-Data": '"cache", "storage"',
      "Cache-Control": "no-store",
    },
  });
}
