import { eq, sql } from "drizzle-orm";
import type { WebhookEventPayload } from "resend";
import { type Database, db } from "@/db";
import { userConsents, users } from "@/db/schema/auth";
import { emailSuppressions, emailWebhookEvents } from "@/db/schema/email";
import { ACTIVE_PRIVACY_POLICY_VERSION } from "@/shared/schemas/privacy";

export type SuppressionReason =
	| "hard_bounce"
	| "complaint"
	| "soft_bounce_limit"
	| "manual"
	| "unsubscribe";

export interface UpsertSuppressionInput {
	email: string;
	reason: SuppressionReason;
	bounceType?: string | null;
	bounceSubType?: string | null;
	sourceEmailId?: string | null;
	notes?: string | null;
	suppressedAt?: Date;
}

export interface RecordWebhookEventInput {
	svixId: string;
	emailId: string | null;
	eventType: string;
	recipientEmails: string[];
	deliveredAt: Date | null;
	payload: unknown;
	receivedAt: Date;
}

export interface SuppressionRepository {
	findSuppressionByEmail(
		normalizedEmail: string,
	): Promise<{ id: string; reason: SuppressionReason } | null>;
	upsertSuppression(input: UpsertSuppressionInput): Promise<void>;
	hasWebhookEvent(svixId: string): Promise<boolean>;
	recordWebhookEvent(input: RecordWebhookEventInput): Promise<void>;
	revokeMarketingConsentByEmail(
		normalizedEmail: string,
		recordedAt: Date,
	): Promise<string[]>;
}

export interface SuppressionServiceDeps {
	repository?: SuppressionRepository;
	now?: () => Date;
	logger?: Pick<Console, "info" | "warn" | "error">;
}

export interface HandleResendWebhookResult {
	status: "ok";
	idempotentReplay: boolean;
	eventType: string;
	suppressedEmails: string[];
	consentRevokedUserIds: string[];
}

const HARD_BOUNCE_TYPES = new Set(["permanent", "hard", "undetermined"]);

/**
 * Extracts and normalizes an email address (supports both `user@domain` and `Name <user@domain>`).
 */
export function normalizeEmailAddress(raw: string): string {
	const trimmed = raw.trim();
	const bracketMatch = /<([^>]+)>/.exec(trimmed);
	const extracted = bracketMatch ? bracketMatch[1] : trimmed;
	return extracted.trim().toLowerCase();
}

/**
 * Determines whether a Resend bounce payload represents a permanent hard bounce.
 */
export function isHardBounce(bounce?: {
	type?: string | null;
	subType?: string | null;
}): boolean {
	const type = bounce?.type?.trim().toLowerCase();
	if (!type) {
		return false;
	}
	return HARD_BOUNCE_TYPES.has(type);
}

function extractRecipientEmails(event: WebhookEventPayload): string[] {
	const data = event.data as unknown as Record<string, unknown>;
	const rawList: string[] = [];

	if (Array.isArray(data.to)) {
		for (const item of data.to) {
			if (typeof item === "string" && item.trim()) {
				rawList.push(item);
			}
		}
	} else if (typeof data.email === "string" && data.email.trim()) {
		rawList.push(data.email);
	}

	return Array.from(
		new Set(
			rawList.map(normalizeEmailAddress).filter((addr) => addr.includes("@")),
		),
	);
}

function extractEmailId(event: WebhookEventPayload): string | null {
	const data = event.data as unknown as Record<string, unknown>;
	return typeof data.email_id === "string" && data.email_id.trim()
		? data.email_id.trim()
		: null;
}

export function createDrizzleSuppressionRepository(
	database: Database = db,
): SuppressionRepository {
	return {
		async findSuppressionByEmail(normalizedEmail: string) {
			const [row] = await database
				.select({
					id: emailSuppressions.id,
					reason: emailSuppressions.reason,
				})
				.from(emailSuppressions)
				.where(eq(emailSuppressions.email, normalizedEmail))
				.limit(1);

			return row ?? null;
		},

		async upsertSuppression(input: UpsertSuppressionInput) {
			const nowDate = input.suppressedAt ?? new Date();
			const normalizedEmail = normalizeEmailAddress(input.email);

			await database
				.insert(emailSuppressions)
				.values({
					email: normalizedEmail,
					reason: input.reason,
					bounceType: input.bounceType ?? null,
					bounceSubType: input.bounceSubType ?? null,
					sourceEmailId: input.sourceEmailId ?? null,
					notes: input.notes ?? null,
					suppressedAt: nowDate,
					createdAt: nowDate,
					updatedAt: nowDate,
				})
				.onConflictDoUpdate({
					target: emailSuppressions.email,
					set: {
						reason: input.reason,
						bounceType: input.bounceType ?? null,
						bounceSubType: input.bounceSubType ?? null,
						sourceEmailId: input.sourceEmailId ?? null,
						notes: input.notes ?? null,
						updatedAt: nowDate,
					},
				});
		},

		async hasWebhookEvent(svixId: string): Promise<boolean> {
			const [existing] = await database
				.select({ id: emailWebhookEvents.id })
				.from(emailWebhookEvents)
				.where(eq(emailWebhookEvents.svixId, svixId))
				.limit(1);
			return Boolean(existing);
		},

		async recordWebhookEvent(input: RecordWebhookEventInput) {
			await database
				.insert(emailWebhookEvents)
				.values({
					svixId: input.svixId,
					emailId: input.emailId,
					eventType: input.eventType,
					recipientEmails: input.recipientEmails,
					deliveredAt: input.deliveredAt,
					payload: input.payload,
					receivedAt: input.receivedAt,
				})
				.onConflictDoNothing({ target: emailWebhookEvents.svixId });
		},

		async revokeMarketingConsentByEmail(
			normalizedEmail: string,
			recordedAt: Date,
		): Promise<string[]> {
			const matchedUsers = await database
				.select({ id: users.id })
				.from(users)
				.where(sql`lower(${users.email}) = ${normalizedEmail}`);

			if (matchedUsers.length === 0) {
				return [];
			}

			await database.insert(userConsents).values(
				matchedUsers.map((userRow) => ({
					userId: userRow.id,
					consentType: "marketing_email" as const,
					policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
					granted: false,
					ipAddress: "0.0.0.0",
					userAgent: "resend-webhook/email.complained",
					recordedAt,
				})),
			);

			return matchedUsers.map((u) => u.id);
		},
	};
}

/**
 * Creates the email suppression and Resend delivery webhook processing service.
 */
export function createSuppressionService(deps: SuppressionServiceDeps = {}) {
	const repository = deps.repository ?? createDrizzleSuppressionRepository(db);
	const now = deps.now ?? (() => new Date());
	const logger = deps.logger ?? console;

	async function isEmailSuppressed(rawEmail: string): Promise<boolean> {
		const normalized = normalizeEmailAddress(rawEmail);
		if (!normalized) {
			return false;
		}
		const found = await repository.findSuppressionByEmail(normalized);
		return Boolean(found);
	}

	async function suppressEmail(input: UpsertSuppressionInput): Promise<void> {
		await repository.upsertSuppression({
			...input,
			email: normalizeEmailAddress(input.email),
			suppressedAt: input.suppressedAt ?? now(),
		});
	}

	async function handleResendWebhookEvent(params: {
		svixId: string;
		event: WebhookEventPayload;
	}): Promise<HandleResendWebhookResult> {
		const { svixId, event } = params;
		const alreadyProcessed = await repository.hasWebhookEvent(svixId);
		if (alreadyProcessed) {
			return {
				status: "ok",
				idempotentReplay: true,
				eventType: event.type,
				suppressedEmails: [],
				consentRevokedUserIds: [],
			};
		}

		const receivedAt = now();
		const emailId = extractEmailId(event);
		const recipientEmails = extractRecipientEmails(event);
		const suppressedEmails: string[] = [];
		const consentRevokedUserIds: string[] = [];
		let deliveredAt: Date | null = null;

		switch (event.type) {
			case "email.delivered": {
				const parsedDate = new Date(event.created_at);
				deliveredAt = Number.isNaN(parsedDate.getTime())
					? receivedAt
					: parsedDate;
				logger.info("[Resend Webhook] Email delivered", {
					emailId,
					recipients: recipientEmails,
					deliveredAt: deliveredAt.toISOString(),
				});
				break;
			}

			case "email.bounced": {
				const bounce = event.data.bounce;
				if (isHardBounce(bounce)) {
					for (const email of recipientEmails) {
						await repository.upsertSuppression({
							email,
							reason: "hard_bounce",
							bounceType: bounce.type,
							bounceSubType: bounce.subType,
							sourceEmailId: emailId,
							notes: bounce.message,
							suppressedAt: receivedAt,
						});
						suppressedEmails.push(email);
					}
					logger.warn("[Resend Webhook] Hard bounce suppressed", {
						emailId,
						suppressedEmails,
						bounceType: bounce.type,
						bounceSubType: bounce.subType,
					});
				} else {
					logger.info("[Resend Webhook] Soft/transient bounce recorded", {
						emailId,
						recipients: recipientEmails,
						bounceType: bounce.type,
						bounceSubType: bounce.subType,
					});
				}
				break;
			}

			case "email.complained": {
				for (const email of recipientEmails) {
					await repository.upsertSuppression({
						email,
						reason: "complaint",
						sourceEmailId: emailId,
						notes: "Recipient marked email as spam (email.complained)",
						suppressedAt: receivedAt,
					});
					suppressedEmails.push(email);

					const revokedIds = await repository.revokeMarketingConsentByEmail(
						email,
						receivedAt,
					);
					consentRevokedUserIds.push(...revokedIds);
				}
				logger.warn(
					"[Resend Webhook] Spam complaint suppressed and consent revoked",
					{
						emailId,
						suppressedEmails,
						consentRevokedUserIds,
					},
				);
				break;
			}

			case "email.suppressed": {
				for (const email of recipientEmails) {
					await repository.upsertSuppression({
						email,
						reason: "manual",
						sourceEmailId: emailId,
						notes: event.data.suppressed.message,
						suppressedAt: receivedAt,
					});
					suppressedEmails.push(email);
				}
				break;
			}

			default: {
				logger.info(`[Resend Webhook] Event diterima: ${event.type}`, {
					emailId,
				});
				break;
			}
		}

		await repository.recordWebhookEvent({
			svixId,
			emailId,
			eventType: event.type,
			recipientEmails,
			deliveredAt,
			payload: event,
			receivedAt,
		});

		return {
			status: "ok",
			idempotentReplay: false,
			eventType: event.type,
			suppressedEmails,
			consentRevokedUserIds,
		};
	}

	return {
		isEmailSuppressed,
		suppressEmail,
		handleResendWebhookEvent,
	};
}

export type SuppressionService = ReturnType<typeof createSuppressionService>;

export const suppressionService = createSuppressionService();
