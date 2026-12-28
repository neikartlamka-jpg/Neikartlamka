import { redirect } from "next/navigation";

/** Old address: sign-up is now Email → Create account on /account. Keeps ?next=. */
export default async function SignUpPage({ searchParams }: PageProps<"/account/sign-up">) {
  const sp = await searchParams;
  const q = new URLSearchParams({ tab: "email", mode: "signup" });
  if (typeof sp.next === "string") q.set("next", sp.next);
  redirect(`/account?${q}`);
}
