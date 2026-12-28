import { redirect } from "next/navigation";

/** Old address: email sign-in is now the Email tab of /account. Keeps ?next= and ?verified=. */
export default async function EmailSignInPage({ searchParams }: PageProps<"/account/email">) {
  const sp = await searchParams;
  const q = new URLSearchParams({ tab: "email" });
  if (typeof sp.next === "string") q.set("next", sp.next);
  if (sp.verified === "1") q.set("verified", "1");
  redirect(`/account?${q}`);
}
