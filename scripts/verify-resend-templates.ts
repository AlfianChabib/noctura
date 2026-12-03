import type { ReactElement } from "react";
import { config } from "dotenv";

function loadEnvCascade() {
	const mode = process.env.APP_ENV || process.env.NODE_ENV || "production";
	config({
		path: [`.env.${mode}.local`, `.env.${mode}`, ".env.local", ".env"],
	});
}

const GMAIL_CLIP_LIMIT_BYTES = 102 * 1024;

function resolveTargetEmail(argv: readonly string[]): string {
	const toArg = argv.find((arg) => arg.startsWith("--to="));
	const candidate = toArg?.slice("--to=".length).trim();
	return candidate && candidate.length > 0 ? candidate : "delivered@resend.dev";
}

async function main() {
	loadEnvCascade();

	const [
		{ render },
		{ default: DsrNotificationEmail },
		{ default: OrderConfirmationEmail },
		{ default: OrderShippedEmail },
		{ default: RmaStatusEmail },
		{ default: VerificationEmail },
		{ buildEmailIdempotencyKey, sendTransactionalEmail },
	] = await Promise.all([
		import("react-email"),
		import("@/emails/dsr-notification-email"),
		import("@/emails/order-confirmation-email"),
		import("@/emails/order-shipped-email"),
		import("@/emails/rma-status-email"),
		import("@/emails/verification-email"),
		import("@/server/services/email/email-sender.service"),
	]);

	const targetEmail = resolveTargetEmail(process.argv.slice(2));
	const runTag = `golive-${Date.now()}`;

	const templates: ReadonlyArray<{
		key: string;
		eventType: string;
		subject: string;
		element: ReactElement;
	}> = [
		{
			key: "verification",
			eventType: "email-verification",
			subject: `[Noctura Go-Live Check] 1/5 Verifikasi Akun (${runTag})`,
			element: VerificationEmail({
				...VerificationEmail.PreviewProps,
				email: targetEmail,
			}),
		},
		{
			key: "order-confirmation",
			eventType: "order-confirmation",
			subject: `[Noctura Go-Live Check] 2/5 Konfirmasi Pesanan (${runTag})`,
			element: OrderConfirmationEmail(OrderConfirmationEmail.PreviewProps),
		},
		{
			key: "order-shipped",
			eventType: "shipping-update",
			subject: `[Noctura Go-Live Check] 3/5 Resi AWB Pengiriman (${runTag})`,
			element: OrderShippedEmail(OrderShippedEmail.PreviewProps),
		},
		{
			key: "rma-status",
			eventType: "rma-status",
			subject: `[Noctura Go-Live Check] 4/5 Pembaruan Retur RMA (${runTag})`,
			element: RmaStatusEmail(RmaStatusEmail.PreviewProps),
		},
		{
			key: "dsr-notification",
			eventType: "dsr-notification",
			subject: `[Noctura Go-Live Check] 5/5 Tanda Terima DSR UU PDP (${runTag})`,
			element: DsrNotificationEmail(DsrNotificationEmail.PreviewProps),
		},
	];

	const summary: Array<{
		template: string;
		htmlBytes: number;
		withinGmailLimit: boolean;
		status: string;
		emailId: string;
	}> = [];

	let hasFailure = false;

	for (const tpl of templates) {
		const [html, text] = await Promise.all([
			render(tpl.element),
			render(tpl.element, { plainText: true }),
		]);
		const htmlBytes = Buffer.byteLength(html, "utf8");
		const withinGmailLimit = htmlBytes < GMAIL_CLIP_LIMIT_BYTES;

		const result = await sendTransactionalEmail({
			to: targetEmail,
			subject: tpl.subject,
			idempotencyKey: buildEmailIdempotencyKey(
				tpl.eventType,
				`${runTag}-${tpl.key}`,
			),
			html,
			text,
		});

		if (!result.success) {
			hasFailure = true;
			summary.push({
				template: tpl.key,
				htmlBytes,
				withinGmailLimit,
				status: `FAILED: ${result.error.name} (${result.error.message})`,
				emailId: "-",
			});
		} else {
			summary.push({
				template: tpl.key,
				htmlBytes,
				withinGmailLimit,
				status: "SENT",
				emailId: result.emailId,
			});
		}
	}

	console.log(`Target recipient: ${targetEmail}`);
	console.table(summary);

	if (hasFailure || summary.some((row) => !row.withinGmailLimit)) {
		process.exitCode = 1;
	}
}

main().catch((err) => {
	console.error("Failed to verify 5 email templates:", err);
	process.exitCode = 1;
});
