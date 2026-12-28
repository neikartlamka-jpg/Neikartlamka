import { permanentRedirect } from "next/navigation";

/** An order lives at /orders/[id]; this keeps the account-style path working. */
export default async function AccountOrder({ params }: PageProps<"/account/orders/[id]">) {
  const { id } = await params;
  permanentRedirect(`/orders/${encodeURIComponent(id)}`);
}
