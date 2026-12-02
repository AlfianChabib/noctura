import "dotenv/config";
import assert from "node:assert/strict";
import {
	buildEmailIdempotencyKey,
	sendTransactionalEmail,
} from "../src/server/services/email/email-sender.service";

async function main() {
	const runTag = `smoke-${Date.now()}`;
	const idempotencyKey = buildEmailIdempotencyKey("test-delivery", runTag);

	const payload = {
		to: "delivered@resend.dev",
		subject: `[Noctura] Resend SDK & Idempotency Check (${runTag})`,
		html: `<p>Verifikasi integrasi Resend SDK Noctura berhasil untuk <strong>${runTag}</strong>.</p>`,
		text: `Verifikasi integrasi Resend SDK Noctura berhasil untuk ${runTag}.`,
		idempotencyKey,
	};

	console.log(`Mengirim email uji pertama (${idempotencyKey})...`);
	const first = await sendTransactionalEmail(payload);
	if (!first.success) {
		console.error("Pengiriman pertama gagal:", first.error);
		process.exitCode = 1;
		return;
	}

	console.log(
		`Mengirim ulang dengan idempotencyKey yang sama (${idempotencyKey})...`,
	);
	const second = await sendTransactionalEmail(payload);
	if (!second.success) {
		console.error("Pengiriman ulang gagal:", second.error);
		process.exitCode = 1;
		return;
	}

	assert.equal(
		second.emailId,
		first.emailId,
		"Idempotency key harus mengembalikan emailId yang sama tanpa pengiriman ganda.",
	);

	console.log("VERIFIKASI SUKSES:", {
		idempotencyKey,
		firstEmailId: first.emailId,
		secondEmailId: second.emailId,
		deduplicated: first.emailId === second.emailId,
	});
}

main().catch((error) => {
	console.error("Script verifikasi gagal:", error);
	process.exitCode = 1;
});
