CREATE TYPE "email_suppression_reason" AS ENUM('hard_bounce', 'complaint', 'soft_bounce_limit', 'manual', 'unsubscribe');--> statement-breakpoint
CREATE TABLE "email_suppressions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"email" varchar(255) NOT NULL,
	"reason" "email_suppression_reason" NOT NULL,
	"bounce_type" varchar(40),
	"bounce_sub_type" varchar(60),
	"source_email_id" varchar(128),
	"notes" text,
	"suppressed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"svix_id" varchar(128) NOT NULL,
	"email_id" varchar(128),
	"event_type" varchar(64) NOT NULL,
	"recipient_emails" jsonb NOT NULL,
	"delivered_at" timestamp with time zone,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "email_suppressions_email_uq" ON "email_suppressions" ("email");--> statement-breakpoint
CREATE INDEX "email_suppressions_reason_idx" ON "email_suppressions" ("reason");--> statement-breakpoint
CREATE UNIQUE INDEX "email_webhook_events_svix_id_uq" ON "email_webhook_events" ("svix_id");--> statement-breakpoint
CREATE INDEX "email_webhook_events_email_id_idx" ON "email_webhook_events" ("email_id");--> statement-breakpoint
CREATE INDEX "email_webhook_events_type_received_idx" ON "email_webhook_events" ("event_type","received_at" DESC NULLS LAST);