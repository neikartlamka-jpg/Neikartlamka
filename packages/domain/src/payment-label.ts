/**
 * How a customer paid, in words staff read at a glance (admin sale alert, phase1plan.md 9.6: "order number,
 * amount, shops, payment method"). `providerMethod` is what the gateway reported for an online payment
 * (Cashfree's payment_group, e.g. "upi", "credit_card", "net_banking"); unknown values read as "Online".
 */
const ONLINE_LABEL: Record<string, string> = {
  upi: "UPI",
  credit_card: "Card",
  debit_card: "Card",
  card: "Card",
  prepaid_card: "Card",
  credit_card_emi: "Card EMI",
  debit_card_emi: "Card EMI",
  emi: "EMI",
  cardless_emi: "EMI",
  net_banking: "Net banking",
  netbanking: "Net banking",
  wallet: "Wallet",
  pay_later: "Pay later",
  bank_transfer: "Bank transfer",
};

export function paymentMethodLabel(
  paymentMethod: "cod" | "online",
  providerMethod?: string | null,
): string {
  if (paymentMethod === "cod") return "Cash on delivery (COD)";
  const key = (providerMethod ?? "").trim().toLowerCase();
  return ONLINE_LABEL[key] ?? "Online";
}
