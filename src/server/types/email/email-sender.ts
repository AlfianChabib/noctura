import type { ReactElement } from "react";
import type {
	Attachment,
	CreateEmailOptions,
	CreateEmailRequestOptions,
	CreateEmailResponse,
	Tag,
} from "resend";

export type EmailEventType =
	| "email-verification"
	| "password-reset"
	| "order-confirmation"
	| "shipping-update"
	| "rma-status"
	| "dsr-notification"
	| "test-delivery"
	| (string & {});

export interface SendEmailOptions {
	to: string | string[];
	subject: string;
	idempotencyKey: string;
	from?: string;
	replyTo?: string | string[];
	react?: ReactElement;
	html?: string;
	text?: string;
	headers?: Record<string, string>;
	tags?: Tag[];
	attachments?: Attachment[];
}

export interface EmailSendError {
	name: string;
	message: string;
	statusCode: number | null;
	retryable: boolean;
}

export type SendEmailResult =
	| {
			success: true;
			emailId: string;
			idempotencyKey: string;
	  }
	| {
			success: false;
			idempotencyKey: string;
			error: EmailSendError;
	  };

export interface ResendEmailTransport {
	emails: {
		send: (
			payload: CreateEmailOptions,
			options?: CreateEmailRequestOptions,
		) => Promise<CreateEmailResponse>;
	};
}

export interface EmailSenderServiceDeps {
	getClient?: () => ResendEmailTransport;
	getFromEmail?: () => string;
	isEmailSuppressed?: (email: string) => Promise<boolean>;
	maxRetries?: number;
	baseDelayMs?: number;
	jitterMs?: number;
	sleep?: (ms: number) => Promise<void>;
	logger?: Pick<Console, "error" | "warn">;
}

export interface EmailSenderService {
	sendTransactionalEmail(options: SendEmailOptions): Promise<SendEmailResult>;
}
