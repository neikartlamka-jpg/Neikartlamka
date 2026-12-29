/**
 * Policy pages. Terms, privacy, returns, cancellation, delivery, grievance and seller terms follow NEIKart's own
 * "Terms & Conditions, Privacy Policy and Marketplace Policies" (December 2026), filled in with the rules built into
 * the product. Ranking, dark patterns and rider terms are still the developers' drafts. The client's lawyer should
 * review all of them (Consumer Protection (E-Commerce) Rules 2020, DPDP Act 2023, Legal Metrology).
 *
 * Numbers that the product enforces (return days, delivery hours, the 1-hour promise, the WhatsApp window) come
 * from @toumun/domain, so the text and the rules can't drift apart.
 *
 * Changing a page: edit it here and raise its `version` by 1. Then run `pnpm --filter @toumun/db legal:sync`
 * (updates the running database; a changed terms or privacy version asks every user to accept again) and
 * `pnpm --filter @toumun/db legal:export` (rewrites the copies in docs/legal for the lawyer).
 */
import {
  CONTACT,
  EXPRESS,
  hourRangeLabel,
  RIDER_HOURS,
  SECOND_HAND_RETURN_DAYS,
  SELLER_CHAT_DAYS_AFTER_DELIVERY,
} from "@toumun/domain";

const draft =
  "**Draft for review by NEIKart's lawyer. Not legal advice and not yet in force.** " +
  "Written by the developers from the rules built into the website and apps; the final text will replace it.\n\n";

const EFFECTIVE = "29 December 2026";
const about =
  `- **Effective date:** ${EFFECTIVE}\n` +
  `- **Platform:** NEIKart (neikart.in), ${CONTACT.address}\n` +
  `- **Customer support:** [${CONTACT.phoneDisplay}](tel:${CONTACT.phone}) · [${CONTACT.email}](mailto:${CONTACT.email})\n\n`;
const contactList =
  `- Phone: [${CONTACT.phoneDisplay}](tel:${CONTACT.phone})\n` +
  `- Email: [${CONTACT.email}](mailto:${CONTACT.email})\n` +
  `- Address: ${CONTACT.address}`;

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
    title: "Terms and conditions",
    version: 3,
    bodyMd: `${about}## 1. About NEIKart
NEIKart is an online multi-vendor marketplace for Churachandpur (Lamka), Manipur. It lets customers discover and buy products offered by independent individual and business sellers.

NEIKart provides the online platform and the delivery riders. Unless a product page says otherwise, the seller named on the page is responsible for the product, its description, availability and packing.

## 2. Eligibility and accounts
- Give accurate account and contact information.
- You must be 18 or older and able to enter a binding contract under Indian law.
- Keep your login and OTP private. NEIKart will never ask you for your OTP.
- Do not create fraudulent accounts or misuse the platform.
- NEIKart may restrict or suspend an account for fraud, unlawful activity or serious breaches of these terms, subject to applicable law.

## 3. Product listings
Sellers must give accurate information about each product, including:
- Product name, description and real photographs
- Price, including GST, and any other charges
- Whether the item is new or second-hand
- Brand, model and specifications, where relevant
- Condition, defects, damage or missing parts
- Country of origin and the declarations the law requires for packaged products, where applicable

Second-hand products must never be described as new, and sellers must disclose known defects.

## 4. Prices and orders
- Prices are in Indian Rupees (INR) and include GST.
- Delivery charges and every other charge are shown before you pay.
- An order is confirmed once the seller accepts it and payment is confirmed.
- NEIKart may cancel or hold an order where fraud, a wrong price, lack of stock or a legal restriction is reasonably suspected. If you have paid, you get a full refund.
- Please check your order details before you pay.

## 5. Payments
You can pay online through the payment providers on NEIKart (UPI, cards and net banking). Payments are subject to the provider's terms and security checks. Cash on delivery, where offered, is shown at checkout.

NEIKart never asks for your UPI PIN, OTP or full card details by chat or phone.

## 6. Delivery
- NEIKart's own riders deliver orders within our service area. The [Delivery policy](/legal/shipping) has the hours, charges and areas.
- Sellers must pack products securely and hand them over on time.
- Delivery times are estimates and can be affected by weather, road closures or other disruption.
- Give a complete delivery address and a working phone number.
- Responsibility and remedies for loss or damage follow applicable consumer law.

## 7. Returns, refunds and cancellations
You can ask to cancel, return, replace or get a refund under our [Returns and refunds](/legal/returns) and [Cancellation](/legal/cancellation) policies.

Nothing in these terms takes away your rights under consumer law, including rights for defective, deficient, spurious, misdescribed or wrongly supplied products.

## 8. Prohibited products and conduct
Nobody may list, sell, buy or promote illegal, counterfeit, stolen, unsafe or restricted products. NEIKart does not allow:
- Products prohibited by Indian law
- Misleading descriptions or photographs
- Fake ratings, reviews or seller identities
- Manipulated prices or hidden charges
- Discriminatory or abusive conduct
- Taking customers off NEIKart to avoid the marketplace's safeguards

NEIKart may remove a listing, ask for supporting documents or restrict an account when needed to protect users or comply with the law.

## 9. Intellectual property
NEIKart's name, logo, website design, software and original content belong to NEIKart or its licensors and may not be copied or used commercially without permission.

Sellers keep ownership of their lawful product content and allow NEIKart to display and use it to run, promote and support the marketplace.

## 10. Responsibility
NEIKart takes reasonable steps to run a safe and reliable marketplace. It does not make the products sold by independent sellers and cannot promise that every product will meet every expectation.

Nothing in these terms excludes any liability or consumer right that cannot lawfully be excluded under Indian law.

## 11. Changes and governing law
We may update these terms by publishing a new version with its effective date. When a change matters, we ask you to accept the new version the next time you sign in.

These terms are governed by the laws of India. Disputes go to the courts with proper jurisdiction, without affecting your remedies under consumer law.

## 12. Contact
${contactList}`,
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    version: 3,
    bodyMd: `${about}## 1. Information we collect
Depending on how you use NEIKart, we may collect:
- Your name, mobile number and email address
- Delivery and billing addresses
- Account and profile information
- Orders, payment status, refunds and transaction references
- For sellers: business details, bank account for payouts and verification documents
- Support messages and complaints
- Device, log, security and usage information

We collect only what we reasonably need for the purposes below.

## 2. How we use it
- To create and manage customer and seller accounts
- To process orders, payments, deliveries and refunds
- To verify sellers and prevent fraud
- To answer support requests and resolve complaints
- To keep the platform secure and improve it
- To meet legal, tax, accounting and regulatory duties
- To send offers, only where the law allows and you have agreed

## 3. Who we share it with
Only as far as needed:
- The seller and the rider handling your order (your name, phone and address)
- Payment gateways and banks
- Hosting, software and security providers
- Government authorities or law enforcement, where the law requires it

**NEIKart does not sell your personal information.**

## 4. WhatsApp chat with a shop
You can chat with a shop on WhatsApp from the product, shop and order pages, and the shop can start a WhatsApp chat with you about your order. When either of you opens that chat, **the shop sees your phone number on WhatsApp**. The shop can start a chat only while your order is active and for ${days(SELLER_CHAT_DAYS_AFTER_DELIVERY)} after delivery. NEIKart does not read or store these chats. Shops may use your number only for your order.

## 5. Security and how long we keep data
We use reasonable technical and organisational safeguards against unauthorised access, loss, misuse or disclosure.

We keep information only as long as needed, or as the law requires:
- Order and tax records: 8 years
- Security logs: at least 1 year
- Everything else: deleted when you delete your account

## 6. Your rights
You can download your data, correct it, withdraw consent or delete your account from **Account → Privacy**, subject to the records the law asks us to keep. For any other privacy request or concern, email [${CONTACT.email}](mailto:${CONTACT.email}) or contact our [grievance officer](/legal/grievance).

## 7. Children
NEIKart accounts are for people aged 18 or older. We do not knowingly collect personal information from children.

## 8. Changes
We may update this policy. The latest version and its effective date are always on this page, and we ask you to accept an important change.`,
  },
  {
    slug: "returns",
    title: "Returns and refunds",
    version: 3,
    bodyMd: `${about}## 1. When you can ask for a return or refund
You can ask for a return or refund if a product:
- Arrives damaged or defective
- Is materially different from its description
- Is the wrong product or quantity
- Is counterfeit or spurious
- Is missing parts or accessories shown in the listing
- Is not delivered within the promised time, depending on the facts

## 2. Return windows
- Fashion, footwear, electronics, home and local products: 7 days from delivery
- Groceries, fresh produce, beauty and personal care: not returnable once opened, but we replace items that arrive damaged or wrong

The product page shows the window for each item before you buy. A category restriction never overrides your rights under consumer law.

## 3. Second-hand products
Check the condition, photos and defects shown on the page before you buy. You can return a second-hand item **if it is not as described**, within **${days(SECOND_HAND_RETURN_DAYS)} of delivery, with photos** of the problem. Ordinary signs of use that were shown on the page are not a defect, and a change of mind is not a reason to return. Disclosing that an item is second-hand never removes your legal remedies for undisclosed defects, misdescription or counterfeits.

## 4. Made-to-order items
Some items are made for you after you order (for example a puan woven to order). The product page shows how many days the shop needs. They follow the return window of their category, counted from delivery.

## 5. How to ask for a return
1. Sign in to your NEIKart account.
2. Open the order.
3. Choose return, refund or report a problem.
4. Explain the issue and add photos where they help.
5. Follow the pickup instructions we send you.

The shop gives its view and NEIKart decides; a shop cannot refuse a valid refund on its own.

## 6. Refunds
Approved refunds go back to the original payment method, usually within 5–7 working days after the return reaches the shop (your bank may take longer). Cash on delivery orders are refunded to your bank account or UPI ID. We tell you the refund status and reference number.`,
  },
  {
    slug: "shipping",
    title: "Delivery",
    version: 3,
    bodyMd: `${about}We deliver in Churachandpur town (pincodes 795006 and 795128) with NEIKart's own riders. Each shop's part of your order is its own delivery.

## Delivery charges
NEIKart sets the delivery charge, not the shop: a charge per shop in your order, sometimes free above an order value, and it can differ by area. You see every charge before you pay, and it never changes afterwards.

## Delivery hours
Riders deliver from **${deliveryHours}** every delivery day. An order placed after the last slot is delivered in the first hour of the next delivery day (${firstHour}), and you see this before you pay.

## Delivery within 1 hour in Lamka town
For an address inside Lamka town we offer **delivery within ${EXPRESS.promiseMinutes / 60} hour** when we can keep the promise: the shop is open and ready quickly, a rider is on duty, and the whole hour fits inside delivery hours. Other addresses and made-to-order items get an honest estimate instead, such as "Today by 5 pm".

## Delays
Delivery times are estimates. Weather, road closures or other disruption can delay an order; we tell you on the order page.

## Handing over
Give the rider your 4-digit delivery code when your order arrives. Please make sure your address and phone number are complete.

## Where shops deliver
Each shop chooses the area it serves. A shop without GST registration can deliver only to addresses in Manipur.`,
  },
  {
    slug: "cancellation",
    title: "Cancellation",
    version: 3,
    bodyMd: `${about}## Before the shop packs your order
Cancel from the order page, with no questions asked. If you paid online, the full amount is refunded automatically.

## After the shop has packed it
Until a rider picks it up you can **ask to cancel**, with a reason. The shop gives its view and NEIKart decides; you see the decision and the reason on the order page. If it is approved and you paid online, you get a full refund.

## Once it is out for delivery
It can no longer be cancelled. If something is wrong with it, follow the [Returns and refunds](/legal/returns) policy.

## When a shop doesn't answer
If a shop declines your order or doesn't accept it in time, we cancel it and refund you in full automatically.

## Charges
NEIKart charges no cancellation fee. Any lawful charge would be shown to you before you place the order.`,
  },
  {
    slug: "grievance",
    title: "Grievance redressal",
    version: 3,
    bodyMd: `${about}If something went wrong and support has not fixed it, contact our grievance officer.

## Grievance officer
- Designation: Grievance Officer, NEIKart
${contactList}

You can also raise a complaint from the [Help centre](/help#report).

## What we do
- Give you a complaint or ticket number
- Acknowledge your complaint within 48 hours
- Try to resolve it within one month of receipt
- Tell you the outcome, or what more we need

## If you are not satisfied
You can use the remedies under Indian consumer law, including the Government of India's National Consumer Helpline: call **1915** (free) or visit [consumerhelpline.gov.in](https://consumerhelpline.gov.in).`,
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
    version: 4,
    bodyMd: `${about}These terms apply to shops that sell on NEIKart.

## 1. Registration
Give accurate identity, contact, address, bank and business details. NEIKart may verify them and ask for more documents.

## 2. Your responsibilities
- List only lawful products you are entitled to sell, and hold every licence they need (for example FSSAI for food).
- Give accurate descriptions, real photos and condition details.
- Say clearly whether a product is new or second-hand.
- Keep stock and prices up to date.
- Accept or decline orders quickly, pack securely and have orders ready on time.
- Answer customer and NEIKart complaints.
- Follow consumer, tax, product safety and legal metrology rules.

If your shop has no GSTIN, you can sell only to customers in Manipur, and NEIKart limits your delivery area to match.

## 3. Commission and fees
NEIKart's starting commission is **5% of each successful sale**, unless your seller dashboard shows a different agreed rate. How discounts, delivery charges, taxes, refunds and payment fees are treated is shown in your statement.

On orders paid online, NEIKart charges a payment fee of 2% of the sale plus 18% GST, unless we tell you otherwise. Cash on delivery orders have no payment fee. The rate in force when the order is placed applies. A cancelled order has no fee, and a refund gives back the same share of the fee.

We change commission or fees only with advance notice, and only for orders placed after the change.

## 4. Payouts
We collect payment from customers and pay you to your verified bank or UPI account on the payout day, after the agreed commission, fees, refunds and reversals. Each deduction is shown in your statement and on NEIKart's monthly invoice to you.

## 5. Returns and complaints
Cooperate with lawful return, replacement and refund requests. You may not refuse a remedy for products that are defective, deficient, spurious or materially misdescribed. Approved refunds are taken from your next payout.

## 6. Customers' phone numbers
When you chat with a customer on WhatsApp about an order, you see their number. Use it only for that order, never for marketing, and never share it.

## 7. Your data
We keep your PAN (last 4 characters), GSTIN, contact details and payout account to pay you and to meet tax law. See the [Privacy policy](/legal/privacy).

## 8. Suspension and closing
NEIKart may suspend listings or a shop for suspected fraud, repeated breaches, unlawful products, misleading listings or failure to fulfil orders. We tell you the reason in writing and how to ask for a review. You can close your shop at any time.

## 9. Contact
${contactList}`,
  },
  {
    slug: "rider-terms",
    title: "Rider terms",
    version: 2,
    bodyMd: `${draft}These terms apply to delivery riders.\n\n## On duty\nWhile you are on duty, delivery jobs are offered to you in the app, from the moment a shop accepts an order. The app does not track or share your location; you mark each pickup and delivery yourself.\n\n## Deliveries\nHand over each order only after the customer gives the 4-digit code. Cash you collect must be deposited the same day.\n\n## Safety\nFollow traffic law, wear a helmet and never deliver alcohol, tobacco or medicines that need a prescription without the checks the law asks for.\n\n## Your data\nWe keep your name, phone number and delivery history to pay you and to handle complaints. See the privacy notice.`,
  },
];
