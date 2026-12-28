CREATE TABLE "seller_invites" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"seller_id" uuid NOT NULL,
	"phone" text,
	"email" text,
	"role" text NOT NULL,
	"invited_by" uuid,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seller_invites_contact_ck" CHECK ("seller_invites"."phone" is not null or "seller_invites"."email" is not null)
);
--> statement-breakpoint
ALTER TABLE "seller_invites" ADD CONSTRAINT "seller_invites_seller_id_sellers_id_fk" FOREIGN KEY ("seller_id") REFERENCES "public"."sellers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_invites" ADD CONSTRAINT "seller_invites_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seller_invites" ADD CONSTRAINT "seller_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seller_invites_seller_idx" ON "seller_invites" USING btree ("seller_id");--> statement-breakpoint
CREATE INDEX "seller_invites_phone_idx" ON "seller_invites" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "seller_invites_email_idx" ON "seller_invites" USING btree ("email");--> statement-breakpoint
CREATE INDEX "seller_members_user_idx" ON "seller_members" USING btree ("user_id");