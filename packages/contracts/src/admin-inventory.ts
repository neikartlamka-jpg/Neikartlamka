import { oc } from "@orpc/contract";
import { z } from "zod";
import { Paise, Uuid } from "./common";

/**
 * Inventory & warehouse (phase2plan.md 4.19), for the own store only. Marketplace shops keep their stock in the
 * seller panel; here it is view-only (sellerStock). `inventory.on_hand` per variant is what checkout reserves
 * against; `stock_levels` splits it by location (a database trigger keeps the two equal). Every change is an
 * `inventory_movements` row (who, when, why, where, supplier and cost), so on hand always equals the sum of
 * movements. Every procedure needs inventory.manage (catalogue manager, admin, owner); every change is audited.
 */

export const ADJUSTMENT_KINDS = ["damaged", "expired", "lost", "found", "count"] as const;
export type AdjustmentKind = (typeof ADJUSTMENT_KINDS)[number];
/** Kinds that take stock away (the rest add, or set to a counted number). */
export const ADJUSTMENT_TAKES = new Set<AdjustmentKind>(["damaged", "expired", "lost"]);

export const MOVEMENT_REASONS = [
  "receive",
  "sale",
  "return",
  "transfer_out",
  "transfer_in",
  "damaged",
  "expired",
  "lost",
  "found",
  "count",
  "restock",
  "adjust",
] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

export const STOCK_FILTERS = ["all", "low", "out", "in"] as const;

const Text = (max: number) => z.string().trim().max(max);
const Reason = z.string().trim().min(3, "Say why in a few words").max(300);
const PageIn = {
  page: z.number().int().min(1).max(1000).default(1),
  pageSize: z.number().int().min(10).max(100).default(25),
};
const Paged = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  });
const Qty = z.number().int().min(1, "At least 1").max(100_000);

// Locations ------------------------------------------------------------------------------------------------------

export const StockLocation = z.object({
  id: Uuid,
  name: z.string(),
  code: z.string(),
  address: z.string().nullable(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  units: z.number().int(),
  valueAtCostPaise: Paise,
  skus: z.number().int(),
});
export type StockLocation = z.infer<typeof StockLocation>;

export const LocationInput = z
  .object({
    id: Uuid.optional(),
    name: z.string().trim().min(2, "Give the place a name").max(60),
    code: z
      .string()
      .trim()
      .min(2)
      .max(12)
      .regex(/^[A-Za-z0-9-]+$/, "Letters, numbers and dashes only")
      .transform((s) => s.toUpperCase()),
    address: Text(200).default(""),
  })
  .strict();

// Stock list -----------------------------------------------------------------------------------------------------

export const InventoryStockRow = z.object({
  variantId: Uuid,
  productId: Uuid,
  title: z.string(),
  variantLabel: z.string(),
  sku: z.string(),
  imageKey: z.string().nullable(),
  productStatus: z.string(),
  onHand: z.number().int(),
  held: z.number().int(),
  available: z.number().int(),
  lowStockAt: z.number().int(),
  stock: z.enum(["ok", "low", "out"]),
  costPaise: Paise.nullable(),
  valueAtCostPaise: Paise.nullable(),
  /** Where it is packed from (the default location unless changed). */
  packingLocation: z.string().nullable(),
  byLocation: z.array(z.object({ locationId: Uuid, name: z.string(), onHand: z.number().int() })),
});
export type InventoryStockRow = z.infer<typeof InventoryStockRow>;

export const InventoryStockTotals = z.object({
  skus: z.number().int(),
  units: z.number().int(),
  held: z.number().int(),
  valueAtCostPaise: Paise,
  /** Variants with no cost recorded (their value isn't counted). */
  uncosted: z.number().int(),
  low: z.number().int(),
  out: z.number().int(),
});

/** For pickers (stock in, adjustment, transfer, count): own-store variants matching a search. */
export const StockVariantOption = z.object({
  variantId: Uuid,
  title: z.string(),
  variantLabel: z.string(),
  sku: z.string(),
  imageKey: z.string().nullable(),
  onHand: z.number().int(),
  available: z.number().int(),
  costPaise: Paise.nullable(),
  byLocation: z.array(z.object({ locationId: Uuid, onHand: z.number().int() })),
});
export type StockVariantOption = z.infer<typeof StockVariantOption>;

/** Dashboard tile (admin.inventory.lowStockSummary): own-store items running low or out. */
export const LowStockSummary = z.object({
  low: z.number().int(),
  out: z.number().int(),
  items: z.array(
    z.object({
      variantId: Uuid,
      productId: Uuid,
      title: z.string(),
      variantLabel: z.string(),
      available: z.number().int(),
      lowStockAt: z.number().int(),
      imageKey: z.string().nullable(),
    }),
  ),
  href: z.string(),
});
export type LowStockSummary = z.infer<typeof LowStockSummary>;

// Suppliers ------------------------------------------------------------------------------------------------------

export const Supplier = z.object({
  id: Uuid,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  gstin: z.string().nullable(),
  supplies: z.string().nullable(),
  notes: z.string().nullable(),
  archived: z.boolean(),
  receipts: z.number().int(),
  totalBoughtPaise: Paise,
  lastReceivedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Supplier = z.infer<typeof Supplier>;

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/;

export const SupplierInput = z
  .object({
    id: Uuid.optional(),
    name: z.string().trim().min(2, "Enter the supplier's name").max(120),
    phone: z
      .string()
      .trim()
      .max(20)
      .regex(/^[+\d][\d\s-]{5,18}$|^$/, "Enter a phone number, for example 98620 12345")
      .default(""),
    email: z.union([z.email("Enter a valid email").max(254), z.literal("")]).default(""),
    address: Text(300).default(""),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(new RegExp(`${GSTIN.source}|^$`), "A GSTIN has 15 characters, like 14ABCDE1234F1Z5")
      .default(""),
    supplies: Text(300).default(""),
    notes: Text(1000).default(""),
  })
  .strict();
export type SupplierInput = z.infer<typeof SupplierInput>;

// Stock in -------------------------------------------------------------------------------------------------------

export const RECEIPT_STATUSES = ["draft", "posted", "cancelled"] as const;

export const ReceiptItemInput = z
  .object({ variantId: Uuid, qty: Qty, unitCostPaise: Paise.max(100_000_000) })
  .strict();

export const ReceiptInput = z
  .object({
    supplierId: Uuid.nullable(),
    locationId: Uuid,
    billNo: Text(40).default(""),
    billDate: z.iso.date(),
    note: Text(500).default(""),
    items: z
      .array(ReceiptItemInput)
      .min(1, "Add at least one item")
      .max(200)
      .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, {
        message: "Each item can be listed once. Change its quantity instead.",
      }),
    /** true: stock rises now; false: saved as a draft to finish later. */
    post: z.boolean().default(true),
  })
  .strict();
export type ReceiptInput = z.infer<typeof ReceiptInput>;

export const ReceiptRow = z.object({
  id: Uuid,
  receiptNo: z.string(),
  status: z.enum(RECEIPT_STATUSES),
  supplierId: Uuid.nullable(),
  supplierName: z.string().nullable(),
  locationName: z.string(),
  billNo: z.string().nullable(),
  billDate: z.string().nullable(),
  itemCount: z.number().int(),
  units: z.number().int(),
  totalCostPaise: Paise,
  createdBy: z.string().nullable(),
  postedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ReceiptRow = z.infer<typeof ReceiptRow>;

export const ReceiptDetail = ReceiptRow.extend({
  locationId: Uuid,
  note: z.string().nullable(),
  postedBy: z.string().nullable(),
  items: z.array(
    z.object({
      variantId: Uuid,
      title: z.string(),
      variantLabel: z.string(),
      sku: z.string(),
      imageKey: z.string().nullable(),
      qty: z.number().int(),
      unitCostPaise: Paise,
      lineCostPaise: Paise,
    }),
  ),
});
export type ReceiptDetail = z.infer<typeof ReceiptDetail>;

// Adjustments ----------------------------------------------------------------------------------------------------

export const AdjustmentInput = z
  .object({
    variantId: Uuid,
    locationId: Uuid,
    kind: z.enum(ADJUSTMENT_KINDS),
    /** damaged/expired/lost: units taken away; found: units added; count: the number actually on the shelf. */
    qty: z.number().int().min(0).max(100_000),
    reason: Reason,
  })
  .strict()
  .refine((a) => a.kind === "count" || a.qty > 0, {
    message: "Enter how many",
    path: ["qty"],
  });

export const InventoryMovement = z.object({
  id: Uuid,
  at: z.string(),
  variantId: Uuid,
  productId: Uuid,
  title: z.string(),
  variantLabel: z.string(),
  sku: z.string(),
  reason: z.string(),
  delta: z.number().int(),
  locationName: z.string().nullable(),
  supplierName: z.string().nullable(),
  unitCostPaise: Paise.nullable(),
  note: z.string().nullable(),
  actorName: z.string().nullable(),
  /** Where it came from: a stock-in, transfer, count or order. */
  ref: z
    .object({ type: z.string(), id: Uuid, label: z.string(), href: z.string().nullable() })
    .nullable(),
});
export type InventoryMovement = z.infer<typeof InventoryMovement>;

// Transfers ------------------------------------------------------------------------------------------------------

export const TRANSFER_STATUSES = ["draft", "sent", "received", "cancelled"] as const;

export const TransferInput = z
  .object({
    fromLocationId: Uuid,
    toLocationId: Uuid,
    note: Text(500).default(""),
    items: z
      .array(z.object({ variantId: Uuid, qty: Qty }).strict())
      .min(1, "Add at least one item")
      .max(200)
      .refine((items) => new Set(items.map((i) => i.variantId)).size === items.length, {
        message: "Each item can be listed once",
      }),
  })
  .strict()
  .refine((t) => t.fromLocationId !== t.toLocationId, {
    message: "Choose two different places",
    path: ["toLocationId"],
  });

export const TransferRow = z.object({
  id: Uuid,
  transferNo: z.string(),
  status: z.enum(TRANSFER_STATUSES),
  fromName: z.string(),
  toName: z.string(),
  itemCount: z.number().int(),
  unitsSent: z.number().int(),
  unitsReceived: z.number().int().nullable(),
  /** Units short (or extra, negative) on receipt. */
  difference: z.number().int().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
});
export type TransferRow = z.infer<typeof TransferRow>;

export const TransferDetail = TransferRow.extend({
  fromLocationId: Uuid,
  toLocationId: Uuid,
  note: z.string().nullable(),
  sentBy: z.string().nullable(),
  receivedBy: z.string().nullable(),
  items: z.array(
    z.object({
      variantId: Uuid,
      title: z.string(),
      variantLabel: z.string(),
      sku: z.string(),
      imageKey: z.string().nullable(),
      qtySent: z.number().int(),
      qtyReceived: z.number().int().nullable(),
      note: z.string().nullable(),
      /** On hand at the sending place now (to check before sending). */
      fromOnHand: z.number().int(),
    }),
  ),
});
export type TransferDetail = z.infer<typeof TransferDetail>;

// Stock counts ---------------------------------------------------------------------------------------------------

export const COUNT_STATUSES = ["open", "review", "posted", "cancelled"] as const;

export const CountRow = z.object({
  id: Uuid,
  countNo: z.string(),
  status: z.enum(COUNT_STATUSES),
  locationName: z.string(),
  items: z.number().int(),
  counted: z.number().int(),
  /** Lines whose count differs from the shelf figure. */
  differences: z.number().int(),
  startedBy: z.string().nullable(),
  createdAt: z.string(),
  postedAt: z.string().nullable(),
});
export type CountRow = z.infer<typeof CountRow>;

export const CountDetail = CountRow.extend({
  locationId: Uuid,
  note: z.string().nullable(),
  postedBy: z.string().nullable(),
  lines: z.array(
    z.object({
      variantId: Uuid,
      title: z.string(),
      variantLabel: z.string(),
      sku: z.string(),
      imageKey: z.string().nullable(),
      /** On hand here when the sheet was opened. */
      expectedQty: z.number().int(),
      /** On hand here now (sales may have happened since). */
      currentQty: z.number().int(),
      countedQty: z.number().int().nullable(),
      /** counted − current: what posting will change. Null until counted. */
      difference: z.number().int().nullable(),
      costPaise: Paise.nullable(),
      countedBy: z.string().nullable(),
    }),
  ),
});
export type CountDetail = z.infer<typeof CountDetail>;

// Marketplace stock (view only) ---------------------------------------------------------------------------------

export const SellerStockRow = z.object({
  variantId: Uuid,
  productId: Uuid,
  title: z.string(),
  variantLabel: z.string(),
  sku: z.string(),
  imageKey: z.string().nullable(),
  storeName: z.string(),
  sellerId: Uuid,
  onHand: z.number().int(),
  held: z.number().int(),
  available: z.number().int(),
  stock: z.enum(["ok", "low", "out"]),
  updatedAt: z.string(),
});
export type SellerStockRow = z.infer<typeof SellerStockRow>;

// Contract -------------------------------------------------------------------------------------------------------

const Id = z.object({ id: Uuid }).strict();

export const adminInventoryContract = {
  inventory: {
    /** For the dashboard: own-store items at or below their low-stock level, and those out of stock. */
    lowStockSummary: oc.input(z.object({}).strict()).output(LowStockSummary),

    locations: oc.input(z.object({}).strict()).output(z.array(StockLocation)),
    saveLocation: oc.input(LocationInput).output(StockLocation),
    /** Turn a place off (only when it holds no stock) or on again. */
    setLocationActive: oc
      .input(z.object({ id: Uuid, active: z.boolean() }).strict())
      .output(StockLocation),
    /** Where online orders are packed from. */
    setDefaultLocation: oc.input(Id).output(StockLocation),

    stock: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            filter: z.enum(STOCK_FILTERS).default("all"),
            locationId: Uuid.optional(),
            sort: z.enum(["title", "available", "value", "updated"]).default("title"),
            dir: z.enum(["asc", "desc"]).default("asc"),
            ...PageIn,
          })
          .strict(),
      )
      .output(
        Paged(InventoryStockRow).extend({
          totals: InventoryStockTotals,
          counts: z.record(z.enum(STOCK_FILTERS), z.number().int()),
        }),
      ),
    variantOptions: oc
      .input(z.object({ q: z.string().trim().max(80).default(""), ids: z.array(Uuid).max(200).optional() }).strict())
      .output(z.array(StockVariantOption)),

    suppliers: oc
      .input(
        z
          .object({ q: z.string().trim().max(80).optional(), archived: z.boolean().default(false), ...PageIn })
          .strict(),
      )
      .output(Paged(Supplier).extend({ archivedCount: z.number().int() })),
    supplier: oc.input(Id).output(Supplier.extend({ recent: z.array(ReceiptRow) })),
    saveSupplier: oc.input(SupplierInput).output(Supplier),
    archiveSupplier: oc
      .input(z.object({ id: Uuid, archived: z.boolean() }).strict())
      .output(Supplier),

    receipts: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            status: z.enum(RECEIPT_STATUSES).optional(),
            supplierId: Uuid.optional(),
            from: z.iso.date().optional(),
            to: z.iso.date().optional(),
            ...PageIn,
          })
          .strict(),
      )
      .output(Paged(ReceiptRow)),
    receipt: oc.input(Id).output(ReceiptDetail),
    createReceipt: oc.input(ReceiptInput).output(ReceiptDetail),
    /** A draft: replace its details and items. */
    updateReceipt: oc.input(ReceiptInput.safeExtend({ id: Uuid })).output(ReceiptDetail),
    postReceipt: oc.input(Id).output(ReceiptDetail),
    cancelReceipt: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(ReceiptDetail),

    adjust: oc.input(AdjustmentInput).output(InventoryMovement),
    adjustments: oc
      .input(
        z
          .object({
            kind: z.enum(ADJUSTMENT_KINDS).optional(),
            q: z.string().trim().max(80).optional(),
            ...PageIn,
          })
          .strict(),
      )
      .output(Paged(InventoryMovement)),

    transfers: oc
      .input(z.object({ status: z.enum(TRANSFER_STATUSES).optional(), ...PageIn }).strict())
      .output(Paged(TransferRow).extend({ counts: z.record(z.enum(TRANSFER_STATUSES), z.number().int()) })),
    transfer: oc.input(Id).output(TransferDetail),
    createTransfer: oc.input(TransferInput).output(TransferDetail),
    /** Stock leaves the sending place now (and is counted at the receiving place while on the way). */
    sendTransfer: oc.input(Id).output(TransferDetail),
    /** Enter what actually arrived; any difference is recorded as lost (short) or found (extra) with the note. */
    receiveTransfer: oc
      .input(
        z
          .object({
            id: Uuid,
            items: z
              .array(z.object({ variantId: Uuid, qtyReceived: z.number().int().min(0).max(100_000), note: Text(200).default("") }).strict())
              .min(1)
              .max(200),
            note: Text(300).default(""),
          })
          .strict(),
      )
      .output(TransferDetail),
    cancelTransfer: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(TransferDetail),

    history: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            variantId: Uuid.optional(),
            locationId: Uuid.optional(),
            reason: z.enum(MOVEMENT_REASONS).optional(),
            from: z.iso.date().optional(),
            to: z.iso.date().optional(),
            ...PageIn,
          })
          .strict(),
      )
      .output(Paged(InventoryMovement)),

    counts: oc
      .input(z.object({ status: z.enum(COUNT_STATUSES).optional(), ...PageIn }).strict())
      .output(Paged(CountRow)),
    count: oc.input(Id).output(CountDetail),
    /** Opens a count sheet for a place: every own-store item there (or with stock there), with today's figure. */
    startCount: oc
      .input(z.object({ locationId: Uuid, note: Text(300).default(""), onlyWithStock: z.boolean().default(false) }).strict())
      .output(CountDetail),
    /** Saves counted quantities (blank = not counted yet). */
    saveCount: oc
      .input(
        z
          .object({
            id: Uuid,
            lines: z
              .array(z.object({ variantId: Uuid, countedQty: z.number().int().min(0).max(100_000).nullable() }).strict())
              .max(2000),
          })
          .strict(),
      )
      .output(CountDetail),
    /** Counting is finished: show the differences before posting. */
    reviewCount: oc.input(Id).output(CountDetail),
    /** Back to counting from review. */
    reopenCount: oc.input(Id).output(CountDetail),
    /** Posts every difference as a "count" adjustment. */
    postCount: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(CountDetail),
    cancelCount: oc.input(z.object({ id: Uuid, reason: Reason }).strict()).output(CountDetail),

    /** Marketplace shops' stock, view only (they manage it in the seller panel). */
    sellerStock: oc
      .input(
        z
          .object({
            q: z.string().trim().max(80).optional(),
            filter: z.enum(["all", "low", "out"]).default("all"),
            storeId: Uuid.optional(),
            ...PageIn,
          })
          .strict(),
      )
      .output(Paged(SellerStockRow).extend({ stores: z.array(z.object({ id: Uuid, name: z.string() })) })),
  },
};
