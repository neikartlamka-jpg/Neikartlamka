ALTER TABLE "seller_orders" ADD COLUMN "payment_fee_policy" text DEFAULT 'platform' NOT NULL;--> statement-breakpoint
ALTER TABLE "seller_orders" ADD COLUMN "payment_fee_bps" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "seller_orders" ADD COLUMN "payment_fee_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "seller_orders" ADD COLUMN "gst_on_payment_fee_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "payment_fee_paise" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payout_items" ADD COLUMN "payment_fee_paise" bigint DEFAULT 0 NOT NULL;