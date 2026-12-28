import { oc } from "@orpc/contract";
import { z } from "zod";
import { TICKET_STATUSES } from "./account";
import { Uuid } from "./common";

/**
 * Seller panel "Disputes" (phase2plan.md 4.5): cases a customer or NEIKart support opened about one of this shop's
 * orders, one thread between the customer, the shop and support, with evidence photos and the SLA clock. Plus the
 * questions this member sent NEIKart from Help. Shop members whose role can open orders (owner, manager, packer).
 */
export const SELLER_CASE_TABS = ["disputes", "mine"] as const;
export const SELLER_CASE_SHOW = ["open", "done", "all"] as const;
/** Evidence photos a shop may add to one reply. */
export const MAX_DISPUTE_REPLY_PHOTOS = 4;

export const SellerCaseRow = z.object({
  id: Uuid,
  ticketNo: z.string(),
  kind: z.enum(["help", "grievance", "dispute"]),
  subject: z.string(),
  status: z.enum(TICKET_STATUSES),
  /** Which deadline is running: the first answer (ack), the decision (resolve), or none when finished. */
  clock: z.enum(["ack", "resolve"]).nullable(),
  dueAt: z.string().nullable(),
  minutesLeft: z.number().int().nullable(),
  /** The last word in the thread isn't the shop's (disputes only). */
  needsReply: z.boolean(),
  order: z.object({ sellerOrderId: Uuid, subOrderNo: z.string() }).nullable(),
  outcome: z.string().nullable(),
  messageCount: z.number().int(),
  photoCount: z.number().int(),
  lastMessageAt: z.string().nullable(),
  createdAt: z.string(),
});
export type SellerCaseRow = z.infer<typeof SellerCaseRow>;

export const SellerCaseMessage = z.object({
  id: Uuid,
  body: z.string(),
  authorRole: z.enum(["customer", "seller", "staff", "system"]),
  /** The shop member who wrote a shop message (null for the customer, support, or a message support recorded for the shop). */
  authorName: z.string().nullable(),
  mine: z.boolean(),
  photos: z.array(z.object({ id: Uuid })),
  createdAt: z.string(),
});
export type SellerCaseMessage = z.infer<typeof SellerCaseMessage>;

export const SellerCaseDetail = SellerCaseRow.extend({
  messages: z.array(SellerCaseMessage),
  canReply: z.boolean(),
  /** Photos can be added to replies (open disputes only). */
  canAttach: z.boolean(),
});
export type SellerCaseDetail = z.infer<typeof SellerCaseDetail>;

export const SellerCaseReplyInput = z
  .object({
    id: Uuid,
    message: z.string().trim().min(2, "Write at least a few words.").max(2000),
    mediaIds: z.array(Uuid).max(MAX_DISPUTE_REPLY_PHOTOS).default([]),
  })
  .strict();

export const sellerDisputesContract = {
  list: oc
    .input(
      z
        .object({
          tab: z.enum(SELLER_CASE_TABS).default("disputes"),
          show: z.enum(SELLER_CASE_SHOW).default("open"),
        })
        .strict(),
    )
    .output(
      z.object({
        items: z.array(SellerCaseRow),
        counts: z.object({ disputesOpen: z.number().int(), needsReply: z.number().int(), mineOpen: z.number().int() }),
      }),
    ),
  detail: oc.input(z.object({ id: Uuid }).strict()).output(SellerCaseDetail),
  reply: oc.input(SellerCaseReplyInput).output(SellerCaseDetail),
};
