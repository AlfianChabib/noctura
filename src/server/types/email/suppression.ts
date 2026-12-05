import type { WebhookEventPayload } from "resend";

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

export interface SuppressionService {
	isEmailSuppressed(rawEmail: string): Promise<boolean>;
	suppressEmail(input: UpsertSuppressionInput): Promise<void>;
	handleResendWebhookEvent(params: {
		svixId: string;
		event: WebhookEventPayload;
	}): Promise<HandleResendWebhookResult>;
}
