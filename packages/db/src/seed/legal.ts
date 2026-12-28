/**
 * Draft policy pages. DRAFT — written by the developers from the rules built into the product, for the
 * client's lawyer and CA to review and replace before launch (phase3plan.md §10). Not legal advice.
 * Written in plain language on purpose.
 *
 * Numbers that the product enforces (return days, delivery hours, the 1-hour promise, the WhatsApp window) come
 * from @toumun/domain, so the text and the rules can't drift apart.
 *
 * Changing a page: edit it here and raise its `version` by 1. Then run `pnpm --filter @toumun/db legal:sync`
 * (updates the running database; a changed terms or privacy version asks every user to accept again) and
 * `pnpm --filter @toumun/db legal:export` (rewrites the copies in docs/legal for the lawyer).
 */
import {
  EXPRESS,
  hourRangeLabel,
  RIDER_HOURS,
  SECOND_HAND_RETURN_DAYS,
  SELLER_CHAT_DAYS_AFTER_DELIVERY,
} from "@toumun/domain";

const draft =
  "**Draft for review by NEIKart's lawyer. Not legal advice and not yet in force.** " +
  "Written by the developers from the rules built into the website and apps; the final text will replace it.\n\n";

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const deliveryHours = hourRangeLabel(RIDER_HOURS.startMin, RIDER_HOURS.endMin);
const firstHour = hourRangeLabel(RIDER_HOURS.startMin, RIDER_HOURS.startMin + 60);

export interface LegalPage {
  slug: string;
  title: string;
  /** Raise by 1 on every change. Terms, privacy, seller and rider terms versions decide when consent is asked again. */
  version: number;
  bodyMd: string;
}

export const LEGAL_PAGES: LegalPage[] = [
  {
    slug: "terms",
    title: "Terms of use",
    version: 2,
    bodyMd: `${draft}NEIKart is a marketplace. Each product is sold by the shop named on its page, not by NEIKart.\n\n## Your account\nYou need a phone number to order. Keep your OTP private. You must be 18 or older to create an account.\n\n## Prices and payment\nPrices include GST. Delivery and cash-on-delivery fees are shown before you pay. You can pay by UPI, card, net banking or cash on delivery where available.\n\n## Orders\nA shop may decline an order if an item is out of stock. If that happens after you paid, we refund you in full to the original payment method.\n\n## Contact\nWrite to help@toumunbazaar.in or call our support number.`,
  },
  {
    slug: "privacy",
    title: "Privacy notice",
    version: 2,
    bodyMd: `${draft}We collect only what we need to deliver your order: your name, phone number, delivery address and order history.\n\n## Why we use it\n- To deliver your orders and tell you about them\n- To prevent fraud on cash-on-delivery orders\n- To meet our legal duties (tax records, grievance handling)\n\n## Who sees it\nThe shop and the rider see your name, phone and address for the orders they handle. We never sell your data.\n\n## WhatsApp with the shop\nYou can chat with a shop on WhatsApp from the product, shop and order pages, and the shop can start a WhatsApp chat with you about your order. When either of you opens that chat, **the shop sees your phone number on WhatsApp**. The shop can start a chat only while your order is active and for ${days(SELLER_CHAT_DAYS_AFTER_DELIVERY)} after it is delivered. The chat stays in your and the shop's own WhatsApp: NEIKart does not read or store it. Shops may use your number only for your order (seller terms).\n\n## Your rights\nYou can download your data, correct it, withdraw consent or delete your account from **Account → Privacy**. Questions go to our grievance officer (details on the Grievance page).\n\n## How long we keep it\nOrder and tax records: 8 years (law). Logs: at least 1 year (law). Everything else is deleted when you delete your account.`,
  },
  {
    slug: "returns",
    title: "Returns and refunds",
    version: 2,
    bodyMd: `${draft}## Return windows\n- Fashion, footwear, electronics, home: 7 days from delivery\n- Groceries, fresh produce, beauty and personal care: not returnable once opened, but we replace items that arrive damaged or wrong\n\nThe product page shows the window for each item before you buy.\n\n## Second-hand items\nSecond-hand items are sold as described on their page (condition, defects, photos). You can return one **only if it is not as described**, and you must ask within **${days(SECOND_HAND_RETURN_DAYS)} of delivery, with photos** of the problem. A change of mind is not a reason to return a second-hand item. This rule is shown on the product page before you buy.\n\n## Made-to-order items\nSome items are made for you after you order (for example a puan woven to order). The product page shows how many days the shop needs to make it; delivery follows. They are never offered for delivery within the hour. They follow the return window of their category, counted from delivery.\n\n_Note for the lawyer: decide whether personalised or custom-made items should be excluded from returns, and say so here._\n\n## How returns are decided\nAsk for a return from the order page, with a reason (photos help). The shop gives its view and NEIKart decides; the shop cannot refuse a refund on its own.\n\n## How refunds work\nOnline payments are refunded to the original method within 5–7 working days after the shop receives the return. Cash-on-delivery orders are refunded to your bank account or UPI ID.`,
  },
  {
    slug: "shipping",
    title: "Delivery",
    version: 2,
    bodyMd: `${draft}We deliver in Churachandpur town (pincodes 795006 and 795128) using our own riders. Each shop's part of your order is its own delivery.\n\n## Delivery charges\nNEIKart sets the delivery charge, not the shop: a charge per shop in your order, sometimes free above an order value, and it can differ by area. You see every charge before you pay, and the charge on your order never changes afterwards.\n\n## Delivery hours\nRiders deliver from **${deliveryHours}** every delivery day. An order placed after the last delivery slot is delivered in the first hour of the next delivery day (${firstHour}), and you see this before you pay.\n\n## Delivery within 1 hour in Lamka town\nFor an address inside Lamka town we offer **delivery within ${EXPRESS.promiseMinutes / 60} hour** when we can keep the promise: the shop is open and ready quickly, a rider is on duty, and the whole hour fits inside delivery hours. We only show "Delivery within 1 hour" when all of this is true. Other addresses, and made-to-order items, get an honest estimate instead, such as "Today by 5 pm" or "Ready in 12 days".\n\n## Handing over\nYou share a 4-digit delivery code with the rider when your order arrives.\n\n## Who can deliver where\nEach shop chooses the area it serves. A shop that is not registered for GST can only deliver to addresses in Manipur.`,
  },
  {
    slug: "cancellation",
    title: "Cancellation",
    version: 2,
    bodyMd: `${draft}## Before the shop packs your order\nYou can cancel from the order page, with no questions asked. If you paid online, the full amount is refunded automatically.\n\n## After the shop has packed it\nYou can no longer cancel straight away, but until a rider picks it up you can **ask to cancel**, with a reason. The shop gives its view and NEIKart decides; you see the decision and the reason on the order page. If the request is approved and you paid online, we refund you in full.\n\n## Once it is out for delivery\nIt can't be cancelled. If something is wrong with it, see the returns policy.\n\n## When a shop doesn't answer\nIf a shop declines your order or doesn't accept it in time, we cancel it and refund you in full automatically.`,
  },
  {
    slug: "grievance",
    title: "Grievance officer",
    version: 2,
    bodyMd: `${draft}If something went wrong and support has not fixed it, write to our grievance officer.\n\n- Name: to be appointed\n- Email: grievance@toumunbazaar.in\n- Address: Churachandpur, Manipur 795128\n\nWe acknowledge every complaint within 48 hours and resolve it within one month. You will receive a copy of your complaint with a ticket number.\n\nYou can also contact the Government of India’s National Consumer Helpline at any time, free: call **1915** or visit [consumerhelpline.gov.in](https://consumerhelpline.gov.in).`,
  },
  {
    slug: "ranking",
    title: "How we rank products",
    version: 2,
    bodyMd: `${draft}Search and category results are ordered by, in this order of importance:\n\n1. Whether the shop delivers to your address\n2. How well the product matches your search\n3. Distance from the shop to you\n4. Stock available\n5. Customer ratings\n\nItems marked **Sponsored** are paid placements and are always labelled.`,
  },
  {
    slug: "dark-patterns",
    title: "Dark pattern self-audit",
    version: 2,
    bodyMd: `${draft}We check our website and apps every year against the 13 dark patterns listed in the Guidelines for Prevention and Regulation of Dark Patterns, 2023.\n\nWe do not use fake urgency or countdown timers, pre-ticked add-ons, hidden fees, confirm-shaming or forced sign-ups. Every charge is shown before you pay.\n\nFirst audit: to be completed before launch.`,
  },
  {
    slug: "seller-terms",
    title: "Seller terms",
    version: 3,
    bodyMd: `${draft}These terms apply to shops that sell on NEIKart.\n\n## Your shop\nYou sell your own goods under your own name. You must hold every licence your goods need (for example FSSAI for food) and tell the truth about prices, stock and quality. If your shop has no GSTIN, you can only sell to customers in Manipur, and NEIKart limits your delivery area to match.\n\n## Orders\nAccept or decline new orders quickly. Pack what was ordered, at the price shown. Cancelling after accepting hurts your rating.\n\n## Customers' phone numbers\nWhen you chat with a customer on WhatsApp about an order, you see their number. Use it only for that order, never for marketing, and never share it.\n\n## Money\nWe collect payment from customers, keep the commission and fees shown in your statement, and pay the rest to your bank or UPI account on the payout day. Delivery charges are set by NEIKart. Refunds approved under our returns policy are taken from your next payout.\n\n**Payment fee (placeholder wording for NEIKart's lawyer).** On orders the customer pays online, NEIKart charges your shop a payment fee: a fixed percentage of the sale (2% unless we tell you otherwise) plus 18% GST, worked out on the same amount as commission. Cash on delivery orders have no payment fee. The rate that applies is the one in force when the order is placed; a change only applies to orders placed after it. If an order is cancelled before delivery there is no fee, and when an order is refunded the same share of the fee is given back. The fee and its GST are shown on your statement and on NEIKart's monthly invoice to you.\n\n## Your data\nWe keep your PAN (last 4 characters), GSTIN, contact details and payout account to pay you and to meet tax law. See the privacy notice.\n\n## Ending\nYou can close your shop at any time. We can suspend a shop that breaks these terms, with a written reason.`,
  },
  {
    slug: "rider-terms",
    title: "Rider terms",
    version: 2,
    bodyMd: `${draft}These terms apply to delivery riders.\n\n## On duty\nWhile you are on duty, delivery jobs are offered to you in the app, from the moment a shop accepts an order. The app does not track or share your location; you mark each pickup and delivery yourself.\n\n## Deliveries\nHand over each order only after the customer gives the 4-digit code. Cash you collect must be deposited the same day.\n\n## Safety\nFollow traffic law, wear a helmet and never deliver alcohol, tobacco or medicines that need a prescription without the checks the law asks for.\n\n## Your data\nWe keep your name, phone number and delivery history to pay you and to handle complaints. See the privacy notice.`,
  },
];
