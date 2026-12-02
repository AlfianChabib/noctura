import {
	index,
	jsonb,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";

export const emailSuppressionReasonEnum = pgEnum("email_suppression_reason", [
	"hard_bounce",
	"complaint",
	"soft_bounce_limit",
	"manual",
	"unsubscribe",
]);

export const emailSuppressions = pgTable(
	"email_suppressions",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		email: varchar("email", { length: 255 }).notNull(),
		reason: emailSuppressionReasonEnum("reason").notNull(),
		bounceType: varchar("bounce_type", { length: 40 }),
		bounceSubType: varchar("bounce_sub_type", { length: 60 }),
		sourceEmailId: varchar("source_email_id", { length: 128 }),
		notes: text("notes"),
		suppressedAt: timestamp("suppressed_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("email_suppressions_email_uq").on(t.email),
		index("email_suppressions_reason_idx").on(t.reason),
	],
);

/**
 * Idempotent audit ledger of verified Resend delivery webhook events.
 */
export const emailWebhookEvents = pgTable(
	"email_webhook_events",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		svixId: varchar("svix_id", { length: 128 }).notNull(),
		emailId: varchar("email_id", { length: 128 }),
		eventType: varchar("event_type", { length: 64 }).notNull(),
		recipientEmails: jsonb("recipient_emails").$type<string[]>().notNull(),
		deliveredAt: timestamp("delivered_at", { withTimezone: true }),
		payload: jsonb("payload").notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(t) => [
		uniqueIndex("email_webhook_events_svix_id_uq").on(t.svixId),
		index("email_webhook_events_email_id_idx").on(t.emailId),
		index("email_webhook_events_type_received_idx").on(
			t.eventType,
			t.receivedAt.desc(),
		),
	],
);
