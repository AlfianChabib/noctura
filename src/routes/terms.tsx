import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";
import { TERMS_CONDITIONS_DOCUMENT } from "@/data/legal-documents";
import { getBaseUrl } from "@/lib/api-client";

export function buildTermsHeadMetadata(origin: string) {
	const cleanOrigin = origin.replace(/\/+$/, "");
	const canonicalUrl = `${cleanOrigin}/terms`;
	const title = `Syarat & Ketentuan (${TERMS_CONDITIONS_DOCUMENT.version}) | NOCTURA`;
	const description =
		"Syarat & Ketentuan Layanan e-commerce Noctura: pemesanan, reservasi stok atomik, pembayaran Midtrans Snap, pengiriman RajaOngkir V2, dan kebijakan retur H+7.";

	return {
		meta: [
			{ title },
			{ name: "description", content: description },
			{ property: "og:site_name", content: "NOCTURA" },
			{ property: "og:title", content: title },
			{ property: "og:description", content: description },
			{ property: "og:url", content: canonicalUrl },
			{ property: "og:type", content: "website" },
		],
		links: [{ rel: "canonical", href: canonicalUrl }],
	};
}

export const Route = createFileRoute("/terms")({
	head: () => buildTermsHeadMetadata(getBaseUrl()),
	component: TermsRoutePage,
});

function TermsRoutePage() {
	return <LegalDocumentPage document={TERMS_CONDITIONS_DOCUMENT} />;
}
