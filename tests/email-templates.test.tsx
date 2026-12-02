import assert from "node:assert/strict";
import test from "node:test";
import type { ComponentType, ReactElement } from "react";
import { render } from "react-email";
import { NOCTURA_OFFICE_ADDRESS } from "@/emails/components/email-layout";
import DsrNotificationEmail from "@/emails/dsr-notification-email";
import OrderConfirmationEmail from "@/emails/order-confirmation-email";
import OrderShippedEmail from "@/emails/order-shipped-email";
import RmaStatusEmail from "@/emails/rma-status-email";
import VerificationEmail from "@/emails/verification-email";

const GMAIL_CLIP_LIMIT_BYTES = 102 * 1024;

async function assertEmailTemplateBaseline(
	label: string,
	element: ReactElement,
) {
	const html = await render(element);
	const text = await render(element, { plainText: true });

	assert.ok(
		html.includes("<!DOCTYPE html"),
		`${label}: HTML must include DOCTYPE`,
	);
	assert.match(
		html,
		/<html[^>]*lang="id"/,
		`${label}: <html> must declare lang="id"`,
	);
	assert.match(
		html,
		/<html[^>]*dir="ltr"/,
		`${label}: <html> must declare dir="ltr"`,
	);
	assert.match(
		html,
		/<body[^>]*lang="id"/,
		`${label}: <body> must declare lang="id"`,
	);
	assert.equal(
		html.includes('lang="en"'),
		false,
		`${label}: rendered HTML must not leak default lang="en"`,
	);
	assert.ok(
		(html.match(/lang="id"/g) ?? []).length >= 3,
		`${label}: lang="id" must appear on <html>, <body>, and inner container`,
	);
	assert.equal(
		(html.match(/<title>/g) ?? []).length,
		1,
		`${label}: must emit exactly one <title> tag`,
	);

	const h1Count = (html.match(/<h1[\s>]/g) ?? []).length;
	assert.equal(h1Count, 1, `${label}: must contain exactly one <h1>`);

	assert.equal(
		/\{\{|\}\}/.test(html),
		false,
		`${label}: rendered HTML must not contain mustache placeholders`,
	);
	assert.equal(
		/\{\{|\}\}/.test(text),
		false,
		`${label}: rendered plainText must not contain mustache placeholders`,
	);

	const byteSize = Buffer.byteLength(html, "utf8");
	assert.ok(
		byteSize < GMAIL_CLIP_LIMIT_BYTES,
		`${label}: rendered HTML (${byteSize} bytes) must stay below 102 KB`,
	);

	assert.ok(
		html.includes(NOCTURA_OFFICE_ADDRESS),
		`${label}: footer must include physical office address`,
	);
	assert.ok(
		html.includes("/privacy"),
		`${label}: footer must include Privacy Center link`,
	);
	assert.ok(
		text.trim().length > 40,
		`${label}: plainText version must be non-empty`,
	);

	return { html, text };
}

test("5.2.1 VerificationEmail renders email_verification and password_reset modes with PreviewProps", async () => {
	assert.ok(VerificationEmail.PreviewProps);

	const verificationRender = await assertEmailTemplateBaseline(
		"VerificationEmail (email_verification)",
		<VerificationEmail {...VerificationEmail.PreviewProps} />,
	);
	assert.ok(verificationRender.html.includes("Verifikasi Alamat Email"));
	assert.ok(
		verificationRender.html.includes(
			VerificationEmail.PreviewProps.recipientName,
		),
	);
	assert.ok(verificationRender.html.includes("60 menit"));

	const resetRender = await assertEmailTemplateBaseline(
		"VerificationEmail (password_reset)",
		<VerificationEmail
			{...VerificationEmail.PreviewProps}
			mode="password_reset"
			expiresInMinutes={30}
		/>,
	);
	assert.ok(resetRender.html.includes("Atur Ulang Kata Sandi"));
	assert.ok(resetRender.html.includes("30 menit"));
});

test("5.2.2 OrderConfirmationEmail renders itemized fashion variants and Rupiah totals", async () => {
	assert.ok(OrderConfirmationEmail.PreviewProps);

	const { html, text } = await assertEmailTemplateBaseline(
		"OrderConfirmationEmail",
		<OrderConfirmationEmail {...OrderConfirmationEmail.PreviewProps} />,
	);

	assert.ok(html.includes("INV-261202-0042"));
	assert.ok(html.includes("Obsidian Black"));
	assert.ok(html.includes("Chalk White"));
	assert.ok(html.includes('<th scope="col"'));
	assert.ok(html.includes("4.048.000"));
	assert.ok(html.includes("ATELIER250"));
	assert.ok(text.includes("INV-261202-0042"));
});

test("5.2.3 OrderShippedEmail renders AWB number, courier metadata, and tracking CTA", async () => {
	assert.ok(OrderShippedEmail.PreviewProps);

	const { html, text } = await assertEmailTemplateBaseline(
		"OrderShippedEmail",
		<OrderShippedEmail {...OrderShippedEmail.PreviewProps} />,
	);

	assert.ok(html.includes("JNE0123456789012"));
	assert.ok(text.includes("JNE (REG)"));
	assert.ok(text.includes("2–3 hari kerja"));
	assert.ok(text.includes("5 digit terakhir nomor telepon"));
	assert.ok(text.includes("Lacak Paket Anda"));
});

test("5.2.4 RmaStatusEmail renders approved, exchange_shipped, refunded, and rejected states", async () => {
	assert.ok(RmaStatusEmail.PreviewProps);

	const approved = await assertEmailTemplateBaseline(
		"RmaStatusEmail (approved)",
		<RmaStatusEmail {...RmaStatusEmail.PreviewProps} />,
	);
	assert.ok(approved.html.includes("RMA-261202-0008"));
	assert.ok(approved.html.includes("Instruksi Pengiriman Balik ke Gudang"));

	const exchangeShipped = await assertEmailTemplateBaseline(
		"RmaStatusEmail (exchange_shipped)",
		<RmaStatusEmail
			{...RmaStatusEmail.PreviewProps}
			status="exchange_shipped"
			exchangeAwbNumber="SICEPAT88990011"
			exchangeCourierLabel="SiCepat — BEST"
		/>,
	);
	assert.ok(exchangeShipped.html.includes("SICEPAT88990011"));

	const refunded = await assertEmailTemplateBaseline(
		"RmaStatusEmail (refunded)",
		<RmaStatusEmail
			{...RmaStatusEmail.PreviewProps}
			requestType="refund"
			status="refunded"
			refundAmountIdr={890000}
			refundChannelLabel="Midtrans Online Refund"
			refundReference="RFND-261202-0088"
		/>,
	);
	assert.ok(refunded.html.includes("890.000"));
	assert.ok(refunded.html.includes("RFND-261202-0088"));

	const rejected = await assertEmailTemplateBaseline(
		"RmaStatusEmail (rejected)",
		<RmaStatusEmail
			{...RmaStatusEmail.PreviewProps}
			status="rejected"
			decisionNotes="Hangtag produk sudah terlepas."
		/>,
	);
	assert.ok(rejected.html.includes("Hangtag produk sudah terlepas."));
});

test("5.2.5 DsrNotificationEmail renders UU PDP receipt with 72-hour calendar SLA deadline", async () => {
	assert.ok(DsrNotificationEmail.PreviewProps);

	const submitted = await assertEmailTemplateBaseline(
		"DsrNotificationEmail (submitted)",
		<DsrNotificationEmail {...DsrNotificationEmail.PreviewProps} />,
	);
	assert.ok(submitted.html.includes("DSR-261202-91F4"));
	assert.match(submitted.text, /72 jam kalender/i);
	assert.ok(submitted.text.includes("PP No. 33 Tahun 2026"));

	const completed = await assertEmailTemplateBaseline(
		"DsrNotificationEmail (completed)",
		<DsrNotificationEmail
			{...DsrNotificationEmail.PreviewProps}
			requestType="erasure"
			status="completed"
			resolutionNotes="Data PII telah dipseudonimisasi sesuai UU PDP dan UU KUP."
		/>,
	);
	assert.ok(completed.text.includes("UU KUP Pasal 28 ayat 11"));
	assert.ok(completed.text.includes("Data PII telah dipseudonimisasi"));
});

test("All 5 templates render safely with empty fallback props (react-email export compatibility)", async () => {
	const EmptyVerification = VerificationEmail as unknown as ComponentType<
		Record<string, never>
	>;
	const EmptyOrderConfirmation =
		OrderConfirmationEmail as unknown as ComponentType<Record<string, never>>;
	const EmptyOrderShipped = OrderShippedEmail as unknown as ComponentType<
		Record<string, never>
	>;
	const EmptyRmaStatus = RmaStatusEmail as unknown as ComponentType<
		Record<string, never>
	>;
	const EmptyDsrNotification = DsrNotificationEmail as unknown as ComponentType<
		Record<string, never>
	>;

	await assertEmailTemplateBaseline(
		"Empty Verification",
		<EmptyVerification />,
	);
	await assertEmailTemplateBaseline(
		"Empty OrderConfirmation",
		<EmptyOrderConfirmation />,
	);
	await assertEmailTemplateBaseline(
		"Empty OrderShipped",
		<EmptyOrderShipped />,
	);
	await assertEmailTemplateBaseline("Empty RmaStatus", <EmptyRmaStatus />);
	await assertEmailTemplateBaseline(
		"Empty DsrNotification",
		<EmptyDsrNotification />,
	);
});
