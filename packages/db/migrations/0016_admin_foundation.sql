CREATE TABLE "audit_chain_head" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"seq" bigint DEFAULT 0 NOT NULL,
	"hash" text,
	CONSTRAINT "audit_chain_head_one_row_ck" CHECK ("audit_chain_head"."id")
);
--> statement-breakpoint
CREATE TABLE "stock_count_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"count_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"expected_qty" integer NOT NULL,
	"counted_qty" integer,
	"counted_by" uuid,
	"counted_at" timestamp with time zone,
	CONSTRAINT "stock_count_items_qty_ck" CHECK ("stock_count_items"."expected_qty" >= 0 and ("stock_count_items"."counted_qty" is null or "stock_count_items"."counted_qty" >= 0))
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"count_no" text NOT NULL,
	"location_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"started_by" uuid,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_counts_count_no_unique" UNIQUE("count_no")
);
--> statement-breakpoint
CREATE TABLE "stock_levels" (
	"variant_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"on_hand" integer DEFAULT 0 NOT NULL,
	"bin" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_levels_variant_id_location_id_pk" PRIMARY KEY("variant_id","location_id"),
	CONSTRAINT "stock_levels_nonneg_ck" CHECK ("stock_levels"."on_hand" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_locations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"address" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_locations_name_unique" UNIQUE("name"),
	CONSTRAINT "stock_locations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "stock_receipt_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"unit_cost_paise" bigint NOT NULL,
	CONSTRAINT "stock_receipt_items_qty_ck" CHECK ("stock_receipt_items"."qty" > 0 and "stock_receipt_items"."unit_cost_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"receipt_no" text NOT NULL,
	"supplier_id" uuid,
	"location_id" uuid NOT NULL,
	"bill_no" text,
	"bill_date" date,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_cost_paise" bigint DEFAULT 0 NOT NULL,
	"note" text,
	"created_by" uuid,
	"posted_by" uuid,
	"posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_receipts_receipt_no_unique" UNIQUE("receipt_no")
);
--> statement-breakpoint
CREATE TABLE "stock_transfer_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transfer_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty_sent" integer NOT NULL,
	"qty_received" integer,
	"note" text,
	CONSTRAINT "stock_transfer_items_qty_ck" CHECK ("stock_transfer_items"."qty_sent" > 0 and ("stock_transfer_items"."qty_received" is null or "stock_transfer_items"."qty_received" >= 0))
);
--> statement-breakpoint
CREATE TABLE "stock_transfers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"transfer_no" text NOT NULL,
	"from_location_id" uuid NOT NULL,
	"to_location_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" uuid,
	"sent_by" uuid,
	"sent_at" timestamp with time zone,
	"received_by" uuid,
	"received_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_transfers_transfer_no_unique" UNIQUE("transfer_no"),
	CONSTRAINT "stock_transfers_locations_ck" CHECK ("stock_transfers"."from_location_id" <> "stock_transfers"."to_location_id")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"address" text,
	"gstin" text,
	"supplies" text,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ad_placements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"placement" text NOT NULL,
	"seller_id" uuid,
	"brand_id" uuid,
	"product_id" uuid,
	"banner_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"price_paise" bigint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"views" bigint DEFAULT 0 NOT NULL,
	"clicks" bigint DEFAULT 0 NOT NULL,
	"notes" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_placements_dates_ck" CHECK ("ad_placements"."ends_at" > "ad_placements"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "admin_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"summary" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"amount_paise" bigint,
	"reason" text NOT NULL,
	"entity_type" text,
	"entity_id" text,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"executed_at" timestamp with time zone,
	"result" jsonb,
	"error" text,
	CONSTRAINT "approval_requests_two_people_ck" CHECK ("approval_requests"."decided_by" is null or "approval_requests"."decided_by" <> "approval_requests"."requested_by")
);
--> statement-breakpoint
CREATE TABLE "broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"href" text,
	"channels" text[] DEFAULT '{push}'::text[] NOT NULL,
	"segment" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"recipient_count" integer DEFAULT 0 NOT NULL,
	"sent_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cms_page_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"page_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"title" text NOT NULL,
	"body_md" text NOT NULL,
	"change_note" text,
	"requires_reaccept" boolean DEFAULT false NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "collection_items" (
	"collection_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_items_collection_id_product_id_pk" PRIMARY KEY("collection_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"image_key" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "collections_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "couriers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"code" text NOT NULL,
	"tracking_url_pattern" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "couriers_name_unique" UNIQUE("name"),
	CONSTRAINT "couriers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "data_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"details" text,
	"source" text DEFAULT 'app' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"handled_by" uuid,
	"resolution" text,
	"export_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"kind" text NOT NULL,
	"format" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"title" text NOT NULL,
	"file_name" text,
	"storage_key" text,
	"bytes" integer,
	"sha256" text,
	"row_count" integer,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "help_articles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"audience" text DEFAULT 'customer' NOT NULL,
	"title" text NOT NULL,
	"body_md" text NOT NULL,
	"category" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_published" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "home_sections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pinned_product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"hidden_product_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_sections_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "payout_holds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_id" uuid NOT NULL,
	"seller_order_id" uuid,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_by" uuid,
	"released_at" timestamp with time zone,
	"release_note" text
);
--> statement-breakpoint
CREATE TABLE "payout_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"payout_id" uuid NOT NULL,
	"seller_order_id" uuid NOT NULL,
	"gross_paise" bigint NOT NULL,
	"commission_paise" bigint DEFAULT 0 NOT NULL,
	"taxes_paise" bigint DEFAULT 0 NOT NULL,
	"adjustments_paise" bigint DEFAULT 0 NOT NULL,
	"net_paise" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payout_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"run_no" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"cutoff_at" timestamp with time zone NOT NULL,
	"payout_count" integer DEFAULT 0 NOT NULL,
	"total_paise" bigint DEFAULT 0 NOT NULL,
	"provider" text DEFAULT 'simulator' NOT NULL,
	"approval_request_id" uuid,
	"note" text,
	"created_by" uuid,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "payout_runs_run_no_unique" UNIQUE("run_no")
);
--> statement-breakpoint
CREATE TABLE "prohibited_keywords" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"keyword" "citext" NOT NULL,
	"scope" text DEFAULT 'all' NOT NULL,
	"reason" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reconciliation_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"source" text NOT NULL,
	"kind" text NOT NULL,
	"provider_ref" text NOT NULL,
	"payment_id" uuid,
	"refund_id" uuid,
	"payout_id" uuid,
	"order_id" uuid,
	"expected_paise" bigint,
	"actual_paise" bigint,
	"details" jsonb,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rider_zones" (
	"rider_user_id" uuid NOT NULL,
	"zone_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rider_zones_rider_user_id_zone_id_pk" PRIMARY KEY("rider_user_id","zone_id")
);
--> statement-breakpoint
CREATE TABLE "sale_alert_recipients" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"push" boolean DEFAULT true NOT NULL,
	"email" text DEFAULT 'each' NOT NULL,
	"sms" boolean DEFAULT true NOT NULL,
	"whatsapp" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_views" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"page" text NOT NULL,
	"name" text NOT NULL,
	"query" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "special_offer_products" (
	"offer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	CONSTRAINT "special_offer_products_offer_id_product_id_pk" PRIMARY KEY("offer_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "special_offers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"title" text NOT NULL,
	"kind" text NOT NULL,
	"value" integer NOT NULL,
	"max_discount_paise" bigint,
	"category_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "special_offers_dates_ck" CHECK ("special_offers"."ends_at" > "special_offers"."starts_at"),
	CONSTRAINT "special_offers_value_ck" CHECK ("special_offers"."value" > 0)
);
--> statement-breakpoint
CREATE TABLE "staff_invites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" "citext" NOT NULL,
	"phone" text,
	"name" text,
	"roles" text NOT NULL,
	"token_hash" text NOT NULL,
	"invited_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_invites_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "two_factors" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"user_id" uuid NOT NULL,
	"verified" boolean DEFAULT true,
	"failed_verification_count" integer DEFAULT 0,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "notification_templates" DROP CONSTRAINT "notification_templates_channel_ck";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "cod_block_reason" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_test_user" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "two_factor_enabled" boolean DEFAULT false;--> statement-breakpoint
ALTER TABLE "sellers" ADD COLUMN "registered_by" uuid;--> statement-breakpoint
ALTER TABLE "sellers" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sellers" ADD COLUMN "suspend_reason" text;--> statement-breakpoint
ALTER TABLE "brands" ADD COLUMN "logo_key" text;--> statement-breakpoint
ALTER TABLE "inventory" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "location_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "supplier_id" uuid;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "unit_cost_paise" bigint;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "product_variants" ADD COLUMN "cost_paise" bigint;--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "courier_id" uuid;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD COLUMN "status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD COLUMN "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commission_rules" ADD COLUMN "retired_by" uuid;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "provider_ref" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "failure_reason" text;--> statement-breakpoint
ALTER TABLE "banners" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "banners" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "banners" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "cms_pages" ADD COLUMN "draft_title" text;--> statement-breakpoint
ALTER TABLE "cms_pages" ADD COLUMN "draft_body_md" text;--> statement-breakpoint
ALTER TABLE "cms_pages" ADD COLUMN "draft_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cms_pages" ADD COLUMN "draft_updated_by" uuid;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD COLUMN "device_id" text;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "limit_per_phone" integer;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "limit_per_device" integer;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "seq" bigint;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "prev_hash" text;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "hash" text;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "roles" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "localities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "platforms" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "min_app_version" text;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "percentage" integer;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "notification_templates" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "notification_templates" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "notification_templates" ADD COLUMN "approval_status" text;--> statement-breakpoint
ALTER TABLE "notification_templates" ADD COLUMN "enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "escalated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "assigned_to" uuid;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "source" text DEFAULT 'app' NOT NULL;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "author_role" text;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "media_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_items" ADD CONSTRAINT "stock_count_items_counted_by_users_id_fk" FOREIGN KEY ("counted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipt_items" ADD CONSTRAINT "stock_receipt_items_receipt_id_stock_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."stock_receipts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipt_items" ADD CONSTRAINT "stock_receipt_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_receipts" ADD CONSTRAINT "stock_receipts_posted_by_users_id_fk" FOREIGN KEY ("posted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_stock_transfers_id_fk" FOREIGN KEY ("transfer_id") REFERENCES "public"."stock_transfers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_location_id_stock_locations_id_fk" FOREIGN KEY ("from_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_location_id_stock_locations_id_fk" FOREIGN KEY ("to_location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_sent_by_users_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_users_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_banner_id_banners_id_fk" FOREIGN KEY ("banner_id") REFERENCES "public"."banners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_placements" ADD CONSTRAINT "ad_placements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_notes" ADD CONSTRAINT "admin_notes_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_page_versions" ADD CONSTRAINT "cms_page_versions_page_id_cms_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."cms_pages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cms_page_versions" ADD CONSTRAINT "cms_page_versions_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_items" ADD CONSTRAINT "collection_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collections" ADD CONSTRAINT "collections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_requests" ADD CONSTRAINT "data_requests_export_id_exports_id_fk" FOREIGN KEY ("export_id") REFERENCES "public"."exports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_articles" ADD CONSTRAINT "help_articles_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_sections" ADD CONSTRAINT "home_sections_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_holds" ADD CONSTRAINT "payout_holds_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_holds" ADD CONSTRAINT "payout_holds_seller_order_id_seller_orders_id_fk" FOREIGN KEY ("seller_order_id") REFERENCES "public"."seller_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_holds" ADD CONSTRAINT "payout_holds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_holds" ADD CONSTRAINT "payout_holds_released_by_users_id_fk" FOREIGN KEY ("released_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_seller_order_id_seller_orders_id_fk" FOREIGN KEY ("seller_order_id") REFERENCES "public"."seller_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_runs" ADD CONSTRAINT "payout_runs_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_runs" ADD CONSTRAINT "payout_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_runs" ADD CONSTRAINT "payout_runs_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prohibited_keywords" ADD CONSTRAINT "prohibited_keywords_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliation_items" ADD CONSTRAINT "reconciliation_items_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_zones" ADD CONSTRAINT "rider_zones_rider_user_id_users_id_fk" FOREIGN KEY ("rider_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rider_zones" ADD CONSTRAINT "rider_zones_zone_id_delivery_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."delivery_zones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_alert_recipients" ADD CONSTRAINT "sale_alert_recipients_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_alert_recipients" ADD CONSTRAINT "sale_alert_recipients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_views" ADD CONSTRAINT "saved_views_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_offer_products" ADD CONSTRAINT "special_offer_products_offer_id_special_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."special_offers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_offer_products" ADD CONSTRAINT "special_offer_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_offers" ADD CONSTRAINT "special_offers_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "special_offers" ADD CONSTRAINT "special_offers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_count_items_uq" ON "stock_count_items" USING btree ("count_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_counts_location_idx" ON "stock_counts" USING btree ("location_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_levels_location_idx" ON "stock_levels" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "stock_receipt_items_receipt_idx" ON "stock_receipt_items" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "stock_receipts_supplier_idx" ON "stock_receipts" USING btree ("supplier_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_items_uq" ON "stock_transfer_items" USING btree ("transfer_id","variant_id");--> statement-breakpoint
CREATE INDEX "stock_transfers_status_idx" ON "stock_transfers" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "suppliers_name_idx" ON "suppliers" USING btree ("name");--> statement-breakpoint
CREATE INDEX "ad_placements_live_idx" ON "ad_placements" USING btree ("placement","status","starts_at");--> statement-breakpoint
CREATE INDEX "admin_notes_entity_idx" ON "admin_notes" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "approval_requests_kind_idx" ON "approval_requests" USING btree ("kind","requested_at");--> statement-breakpoint
CREATE INDEX "approval_requests_entity_idx" ON "approval_requests" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "broadcasts_status_idx" ON "broadcasts" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cms_page_versions_uq" ON "cms_page_versions" USING btree ("page_id","version");--> statement-breakpoint
CREATE INDEX "data_requests_status_idx" ON "data_requests" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "data_requests_user_idx" ON "data_requests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "exports_user_idx" ON "exports" USING btree ("requested_by","created_at");--> statement-breakpoint
CREATE INDEX "exports_status_idx" ON "exports" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "help_articles_slug_uq" ON "help_articles" USING btree ("audience","slug");--> statement-breakpoint
CREATE INDEX "home_sections_position_idx" ON "home_sections" USING btree ("position");--> statement-breakpoint
CREATE INDEX "payout_holds_seller_idx" ON "payout_holds" USING btree ("seller_id","released_at");--> statement-breakpoint
CREATE INDEX "payout_holds_seller_order_idx" ON "payout_holds" USING btree ("seller_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_items_seller_order_uq" ON "payout_items" USING btree ("seller_order_id");--> statement-breakpoint
CREATE INDEX "payout_items_payout_idx" ON "payout_items" USING btree ("payout_id");--> statement-breakpoint
CREATE INDEX "payout_runs_status_idx" ON "payout_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "prohibited_keywords_uq" ON "prohibited_keywords" USING btree ("keyword","scope");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_items_uq" ON "reconciliation_items" USING btree ("source","kind","provider_ref");--> statement-breakpoint
CREATE INDEX "reconciliation_items_status_idx" ON "reconciliation_items" USING btree ("status","detected_at");--> statement-breakpoint
CREATE UNIQUE INDEX "saved_views_user_page_name_uq" ON "saved_views" USING btree ("user_id","page","name");--> statement-breakpoint
CREATE INDEX "special_offers_live_idx" ON "special_offers" USING btree ("status","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "staff_invites_email_idx" ON "staff_invites" USING btree ("email");--> statement-breakpoint
CREATE INDEX "two_factors_user_idx" ON "two_factors" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "two_factors_secret_idx" ON "two_factors" USING btree ("secret");--> statement-breakpoint
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_location_id_stock_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."stock_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_courier_id_couriers_id_fk" FOREIGN KEY ("courier_id") REFERENCES "public"."couriers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_run_id_payout_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."payout_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_movements_location_idx" ON "inventory_movements" USING btree ("location_id","created_at");--> statement-breakpoint
CREATE INDEX "commission_rules_status_idx" ON "commission_rules" USING btree ("status","scope");--> statement-breakpoint
CREATE INDEX "payouts_run_idx" ON "payouts" USING btree ("run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_seq_uq" ON "audit_logs" USING btree ("seq");--> statement-breakpoint
CREATE INDEX "audit_action_idx" ON "audit_logs" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "audit_created_idx" ON "audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "support_tickets_queue_idx" ON "support_tickets" USING btree ("kind","status","acknowledge_by");--> statement-breakpoint
CREATE INDEX "support_tickets_seller_order_idx" ON "support_tickets" USING btree ("seller_order_id");--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_amounts_ck" CHECK ("commission_rules"."fixed_paise" >= 0 and ("commission_rules"."min_paise" is null or "commission_rules"."min_paise" >= 0) and ("commission_rules"."max_paise" is null or "commission_rules"."max_paise" >= coalesce("commission_rules"."min_paise", 0)));--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_valid_ck" CHECK ("commission_rules"."valid_to" is null or "commission_rules"."valid_to" > "commission_rules"."valid_from");--> statement-breakpoint
ALTER TABLE "commission_rules" ADD CONSTRAINT "commission_scope_ck" CHECK (("commission_rules"."scope" = 'platform' and "commission_rules"."category_path" is null and "commission_rules"."seller_id" is null)
        or ("commission_rules"."scope" = 'category' and "commission_rules"."category_path" is not null and "commission_rules"."seller_id" is null)
        or ("commission_rules"."scope" = 'seller' and "commission_rules"."seller_id" is not null and "commission_rules"."category_path" is null)
        or ("commission_rules"."scope" = 'seller_category' and "commission_rules"."seller_id" is not null and "commission_rules"."category_path" is not null)
        or ("commission_rules"."scope" = 'promotion' and "commission_rules"."valid_to" is not null));--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_percentage_ck" CHECK ("feature_flags"."percentage" is null or "feature_flags"."percentage" between 0 and 100);--> statement-breakpoint
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_channel_ck" CHECK ("notification_templates"."channel" in ('sms', 'whatsapp', 'email', 'push', 'inapp'));--> statement-breakpoint
-- ---------------------------------------------------------------------------------------------------------------
-- Hand-written part of 0016 (docs/adr/016-admin-foundation.md). Everything below is idempotent where it can be.
-- ---------------------------------------------------------------------------------------------------------------

-- 1. Audit log hash chain -----------------------------------------------------------------------------------------
-- The canonical text of a row: a JSON array of every column except the chain columns, times in UTC to the microsecond.
-- jsonb's text form is deterministic, so the same row always gives the same text.
CREATE OR REPLACE FUNCTION tb_audit_canonical(r audit_logs) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_array(
    r.seq, r.id, r.actor_id, r.actor_role, r.action, r.entity_type, r.entity_id, r.before, r.after, r.reason, r.ip,
    r.request_id, to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )::text
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION tb_audit_hash(prev text, r audit_logs) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(coalesce(prev, '') || tb_audit_canonical(r), 'UTF8')), 'hex')
$$;
--> statement-breakpoint
INSERT INTO audit_chain_head (id, seq, hash) VALUES (true, 0, NULL) ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
-- Chain the rows written before this migration, oldest first (the append-only trigger is paused for this only).
ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_append_only;
--> statement-breakpoint
DO $$
DECLARE
  r audit_logs;
  n bigint := 0;
  prev text := NULL;
BEGIN
  FOR r IN SELECT * FROM audit_logs ORDER BY created_at, id LOOP
    n := n + 1;
    r.seq := n;
    r.prev_hash := prev;
    r.hash := tb_audit_hash(prev, r);
    UPDATE audit_logs SET seq = r.seq, prev_hash = r.prev_hash, hash = r.hash WHERE id = r.id;
    prev := r.hash;
  END LOOP;
  UPDATE audit_chain_head SET seq = n, hash = prev WHERE id;
END;
$$;
--> statement-breakpoint
ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_append_only;
--> statement-breakpoint
ALTER TABLE audit_logs ALTER COLUMN seq SET NOT NULL;
--> statement-breakpoint
ALTER TABLE audit_logs ALTER COLUMN hash SET NOT NULL;
--> statement-breakpoint
-- Every insert, from any code path: lock the chain, take the next number and the previous hash from the head row,
-- hash this row onto it. The head row's lock is held to commit, so the chain stays one straight line; a transaction
-- that rolls back gives its number back. Callers cannot choose seq, prev_hash or hash.
CREATE OR REPLACE FUNCTION tb_audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  head audit_chain_head;
BEGIN
  PERFORM pg_advisory_xact_lock(7316016);
  UPDATE audit_chain_head SET seq = seq + 1 WHERE id RETURNING * INTO head;
  IF head IS NULL THEN
    RAISE EXCEPTION 'audit_chain_head is missing' USING ERRCODE = 'restrict_violation';
  END IF;
  NEW.seq := head.seq;
  NEW.prev_hash := head.hash;
  NEW.hash := tb_audit_hash(head.hash, NEW);
  UPDATE audit_chain_head SET hash = NEW.hash WHERE id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS audit_logs_chain ON audit_logs;
--> statement-breakpoint
CREATE TRIGGER audit_logs_chain BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION tb_audit_chain();
--> statement-breakpoint
-- The head row may only move forward through the trigger above.
CREATE OR REPLACE FUNCTION tb_audit_head_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.seq < OLD.seq THEN
    RAISE EXCEPTION 'audit_chain_head only moves forward' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_chain_head_guard BEFORE UPDATE OR DELETE ON audit_chain_head FOR EACH ROW EXECUTE FUNCTION tb_audit_head_guard();
--> statement-breakpoint
CREATE TRIGGER audit_chain_head_no_truncate BEFORE TRUNCATE ON audit_chain_head FOR EACH STATEMENT EXECUTE FUNCTION tb_append_only();
--> statement-breakpoint

-- 2. Commission rules: no two active rules for the same scope, category and seller may overlap in time ---------------
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE commission_rules ADD CONSTRAINT commission_rules_no_overlap EXCLUDE USING gist (
  scope WITH =,
  (coalesce(category_path, '')) WITH =,
  (coalesce(seller_id::text, '')) WITH =,
  tstzrange(valid_from, valid_to, '[)') WITH &&
) WHERE (status = 'active');
--> statement-breakpoint

-- 3. Policy page versions: kept forever, one row per published version --------------------------------------------
CREATE TRIGGER cms_page_versions_append_only BEFORE UPDATE OR DELETE ON cms_page_versions FOR EACH ROW EXECUTE FUNCTION tb_append_only();
--> statement-breakpoint
CREATE TRIGGER cms_page_versions_no_truncate BEFORE TRUNCATE ON cms_page_versions FOR EACH STATEMENT EXECUTE FUNCTION tb_append_only();
--> statement-breakpoint
-- Whatever publishes a page (the CMS module, the legal sync), its version is recorded. A module that wants to set
-- requires_reaccept or a change note inserts the version row first; this then does nothing.
CREATE OR REPLACE FUNCTION tb_cms_page_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.published_at IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.version IS DISTINCT FROM OLD.version
      OR NEW.body_md IS DISTINCT FROM OLD.body_md OR NEW.title IS DISTINCT FROM OLD.title) THEN
    INSERT INTO cms_page_versions (page_id, version, title, body_md, published_at)
    VALUES (NEW.id, NEW.version, NEW.title, NEW.body_md, NEW.published_at)
    ON CONFLICT (page_id, version) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER cms_pages_version AFTER INSERT OR UPDATE ON cms_pages FOR EACH ROW EXECUTE FUNCTION tb_cms_page_version();
--> statement-breakpoint
INSERT INTO cms_page_versions (page_id, version, title, body_md, published_at)
SELECT id, version, title, body_md, published_at FROM cms_pages WHERE published_at IS NOT NULL
ON CONFLICT (page_id, version) DO NOTHING;
--> statement-breakpoint

-- 4. Own store stock by location ----------------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS stock_locations_one_default ON stock_locations ((true)) WHERE is_default;
--> statement-breakpoint
INSERT INTO stock_locations (name, code, address, is_default) VALUES ('Main store', 'MAIN', 'New Lamka, Churachandpur', true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- New inventory rows for the platform's own products get the default location.
CREATE OR REPLACE FUNCTION tb_inventory_default_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.location_id IS NULL AND EXISTS (
    SELECT 1 FROM product_variants v JOIN products p ON p.id = v.product_id JOIN stores st ON st.id = p.store_id
    JOIN sellers se ON se.id = st.seller_id WHERE v.id = NEW.variant_id AND se.is_platform_owned
  ) THEN
    NEW.location_id := (SELECT id FROM stock_locations WHERE is_default AND is_active LIMIT 1);
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_default_location BEFORE INSERT ON inventory FOR EACH ROW EXECUTE FUNCTION tb_inventory_default_location();
--> statement-breakpoint
-- Keeps stock_levels summing to inventory.on_hand for own-store rows. A rise goes to the location in the
-- transaction setting toumun.stock_location (set by warehouse code with set_config(..., true)), else to the row's
-- packing location. A fall takes from that location first, then from the fullest others. Transfers between
-- locations change stock_levels only (the total doesn't move).
CREATE OR REPLACE FUNCTION tb_stock_levels_sync() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delta integer;
  target uuid;
  take integer;
  lvl record;
BEGIN
  IF NEW.location_id IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'INSERT' OR OLD.location_id IS NULL THEN
    delta := NEW.on_hand;
  ELSE
    delta := NEW.on_hand - OLD.on_hand;
  END IF;
  IF delta = 0 THEN
    RETURN NULL;
  END IF;
  target := coalesce(nullif(current_setting('toumun.stock_location', true), '')::uuid, NEW.location_id);
  IF delta > 0 THEN
    INSERT INTO stock_levels (variant_id, location_id, on_hand) VALUES (NEW.variant_id, target, delta)
    ON CONFLICT (variant_id, location_id) DO UPDATE SET on_hand = stock_levels.on_hand + excluded.on_hand, updated_at = now();
  ELSE
    delta := -delta;
    FOR lvl IN
      SELECT location_id, on_hand FROM stock_levels WHERE variant_id = NEW.variant_id AND on_hand > 0
      ORDER BY (location_id = target) DESC, on_hand DESC FOR UPDATE
    LOOP
      EXIT WHEN delta = 0;
      take := least(delta, lvl.on_hand);
      UPDATE stock_levels SET on_hand = on_hand - take, updated_at = now()
      WHERE variant_id = NEW.variant_id AND location_id = lvl.location_id;
      delta := delta - take;
    END LOOP;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_stock_levels_sync AFTER INSERT OR UPDATE OF on_hand, location_id ON inventory
  FOR EACH ROW EXECUTE FUNCTION tb_stock_levels_sync();
--> statement-breakpoint
UPDATE inventory i SET location_id = (SELECT id FROM stock_locations WHERE is_default LIMIT 1)
FROM product_variants v JOIN products p ON p.id = v.product_id JOIN stores st ON st.id = p.store_id
JOIN sellers se ON se.id = st.seller_id
WHERE v.id = i.variant_id AND se.is_platform_owned AND i.location_id IS NULL;
--> statement-breakpoint

-- 5. Reference data the admin modules start from ------------------------------------------------------------------
INSERT INTO home_sections (key, kind, title, subtitle, position, config) VALUES
  ('banners', 'banners', 'Offers for you', NULL, 10, '{}'::jsonb),
  ('categories', 'categories', 'Shop by category', NULL, 20, '{}'::jsonb),
  ('featured_products', 'featured_products', 'Featured products', 'Picked by the NEIKart team', 30, '{"limit": 12}'::jsonb),
  ('best_selling', 'best_selling', 'Best sellers', 'What Lamka is buying', 40, '{"limit": 12, "days": 30}'::jsonb),
  ('new_arrivals', 'new_arrivals', 'New arrivals', NULL, 50, '{"limit": 12, "days": 14}'::jsonb),
  ('special_offers', 'special_offers', 'Special offers', NULL, 60, '{"limit": 12}'::jsonb),
  ('recommended', 'recommended', 'Recommended for you', NULL, 70, '{"limit": 12}'::jsonb),
  ('trusted_sellers', 'trusted_sellers', 'Trusted sellers', 'Local shops you can count on', 80, '{"sellerIds": []}'::jsonb),
  ('recently_viewed', 'recently_viewed', 'Recently viewed', NULL, 90, '{"limit": 12}'::jsonb),
  ('customer_support', 'customer_support', 'Need help?', 'Call, chat or write to us', 100, '{}'::jsonb)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- Tracking links are editable in the admin panel; {awb} is replaced by the tracking number.
INSERT INTO couriers (name, code, tracking_url_pattern, sort) VALUES
  ('India Post', 'india_post', 'https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx', 10),
  ('Shiprocket', 'shiprocket', 'https://shiprocket.co/tracking/{awb}', 20),
  ('Delhivery', 'delhivery', 'https://www.delhivery.com/track/package/{awb}', 30),
  ('DTDC', 'dtdc', 'https://www.dtdc.in/tracking.asp', 40),
  ('Blue Dart', 'bluedart', 'https://www.bluedart.com/tracking', 50)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- Second-hand prohibited list (phase1plan.md 9.11) and items never allowed anywhere. Matching is whole-word, case-insensitive,
-- and covers plurals and spacing ("helmet" finds "helmets", "sim card" finds "simcard"), so each item is listed once.
INSERT INTO prohibited_keywords (keyword, scope, reason) VALUES
  ('medicine', 'second_hand', 'Medicines can''t be sold second-hand'),
  ('syrup', 'second_hand', 'Medicines can''t be sold second-hand'),
  ('cosmetics', 'second_hand', 'Cosmetics can''t be sold second-hand'),
  ('makeup', 'second_hand', 'Cosmetics can''t be sold second-hand'),
  ('lipstick', 'second_hand', 'Cosmetics can''t be sold second-hand'),
  ('perfume', 'second_hand', 'Cosmetics can''t be sold second-hand'),
  ('food', 'second_hand', 'Food can''t be sold second-hand'),
  ('undergarment', 'second_hand', 'Undergarments can''t be sold second-hand'),
  ('innerwear', 'second_hand', 'Undergarments can''t be sold second-hand'),
  ('underwear', 'second_hand', 'Undergarments can''t be sold second-hand'),
  ('helmet', 'second_hand', 'Helmets can''t be sold second-hand'),
  ('sim card', 'second_hand', 'SIM cards can''t be sold second-hand'),
  ('gun', 'all', 'Weapons are not allowed'),
  ('pistol', 'all', 'Weapons are not allowed'),
  ('rifle', 'all', 'Weapons are not allowed'),
  ('ammunition', 'all', 'Weapons are not allowed'),
  ('explosive', 'all', 'Explosives are not allowed'),
  ('grenade', 'all', 'Explosives are not allowed'),
  ('ganja', 'all', 'Drugs are not allowed'),
  ('marijuana', 'all', 'Drugs are not allowed'),
  ('heroin', 'all', 'Drugs are not allowed'),
  ('cocaine', 'all', 'Drugs are not allowed'),
  ('opium', 'all', 'Drugs are not allowed'),
  ('liquor', 'all', 'Alcohol is not allowed in Manipur'),
  ('whisky', 'all', 'Alcohol is not allowed in Manipur'),
  ('ivory', 'all', 'Wildlife products are not allowed'),
  ('counterfeit', 'all', 'Fakes are not allowed'),
  ('replica', 'all', 'Fakes are not allowed')
ON CONFLICT (keyword, scope) DO NOTHING;
--> statement-breakpoint
-- Second-approver limits (apps/api/src/lib/approvals.ts reads these; defaults in @toumun/auth/permissions).
INSERT INTO settings (key, value) VALUES
  ('approvals', '{"refundSelfLimitPaise": 200000, "payoutRunLimitPaise": 5000000, "adjustmentLimitPaise": 0, "expiryHours": 24}'::jsonb)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- The owner and admins get sale alerts by default (phase2plan.md 4.13, email and SMS on since 21 Dec).
INSERT INTO sale_alert_recipients (user_id)
SELECT id FROM users WHERE ',' || role || ',' LIKE '%,superadmin,%' OR ',' || role || ',' LIKE '%,admin,%'
ON CONFLICT (user_id) DO NOTHING;
