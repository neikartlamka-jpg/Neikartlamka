/**
 * After signing out: the browser drops this site's cached pages (orders show customers' names and addresses), then
 * goes to the sign-in page. Cookies are left alone: the session cookie belongs to the API and is already removed.
 */
export function GET(request: Request) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: new URL("/signin", request.url).toString(),
      "Clear-Site-Data": '"cache"',
      "Cache-Control": "no-store",
    },
  });
}
