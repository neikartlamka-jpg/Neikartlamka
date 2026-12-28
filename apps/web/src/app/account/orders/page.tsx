import { permanentRedirect } from "next/navigation";

/** Orders live at /orders; people (and old links) also try the account path. */
export default function AccountOrders() {
  permanentRedirect("/orders");
}
