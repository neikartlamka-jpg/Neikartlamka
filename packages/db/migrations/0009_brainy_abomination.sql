ALTER TABLE "stores" ADD COLUMN "delivery_pincodes" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "delivery_localities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "used_age" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "warranty_left" text;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "imei" text;