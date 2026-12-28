CREATE TABLE "admin_alert_recipients" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"email" "citext" NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_alert_recipients_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "notification_templates" (
	"code" text NOT NULL,
	"channel" text NOT NULL,
	"template_id" text NOT NULL,
	"dlt_template_id" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_templates_code_channel_pk" PRIMARY KEY("code","channel"),
	CONSTRAINT "notification_templates_channel_ck" CHECK ("notification_templates"."channel" in ('sms', 'whatsapp'))
);
--> statement-breakpoint
CREATE INDEX "ledger_lines_entry_idx" ON "ledger_lines" USING btree ("entry_id");