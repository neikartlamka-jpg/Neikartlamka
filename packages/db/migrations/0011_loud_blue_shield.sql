CREATE TABLE "delivery_fee_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"scope" text NOT NULL,
	"zone_id" uuid,
	"store_id" uuid,
	"fee_paise" bigint NOT NULL,
	"free_above_paise" bigint,
	"active" boolean DEFAULT true NOT NULL,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_fee_rules_scope_ck" CHECK (("delivery_fee_rules"."scope" = 'platform' and "delivery_fee_rules"."zone_id" is null and "delivery_fee_rules"."store_id" is null)
        or ("delivery_fee_rules"."scope" = 'zone' and "delivery_fee_rules"."zone_id" is not null and "delivery_fee_rules"."store_id" is null)
        or ("delivery_fee_rules"."scope" = 'store' and "delivery_fee_rules"."store_id" is not null and "delivery_fee_rules"."zone_id" is null))
);
--> statement-breakpoint
CREATE TABLE "rider_job_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_order_id" uuid NOT NULL,
	"rider_user_id" uuid NOT NULL,
	"offered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"accepted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "auth_daily_stats" (
	"day" date NOT NULL,
	"event" text NOT NULL,
	"method" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "auth_daily_stats_day_event_method_pk" PRIMARY KEY("day","event","method")
);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "promotion_id" uuid;--> statement-breakpoint
ALTER TABLE "seller_orders" ADD COLUMN "delivery_fee_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_fee_rules" ADD CONSTRAINT "delivery_fee_rules_zone_id_delivery_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_job_offers" ADD CONSTRAINT "rider_job_offers_seller_order_id_seller_orders_id_fk" FOREIGN KEY ("seller_order_id") REFERENCES "public"."seller_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_job_offers" ADD CONSTRAINT "rider_job_offers_rider_user_id_users_id_fk" FOREIGN KEY ("rider_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_fee_rules_scope_idx" ON "delivery_fee_rules" USING btree ("scope","active");--> statement-breakpoint
CREATE UNIQUE INDEX "rider_job_offers_so_rider_uq" ON "rider_job_offers" USING btree ("seller_order_id","rider_user_id");--> statement-breakpoint
CREATE INDEX "rider_job_offers_rider_idx" ON "rider_job_offers" USING btree ("rider_user_id","offered_at");