import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";
import { PRIVACY_POLICY_DOCUMENT } from "@/data/legal-documents";
import { getBaseUrl } from "@/lib/api-client";

export function buildPrivacyPolicyHeadMetadata(origin: string) {
	const cleanOrigin = origin.replace(/\/+$/, "");
	const canonicalUrl = `${cleanOrigin}/privacy-policy`;
	const title = `Kebijakan Privasi (${PRIVACY_POLICY_DOCUMENT.version}) | NOCTURA`;
	const description =
		"Kebijakan Privasi & Pemrosesan Data Pribadi Noctura sesuai UU PDP No. 27/2022, PP No. 33/2026, SLA hak subjek data 3×24 jam, dan retensi UU KUP 10 tahun.";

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

export const Route = createFileRoute("/privacy-policy")({
	head: () => buildPrivacyPolicyHeadMetadata(getBaseUrl()),
	component: PrivacyPolicyRoutePage,
});

function PrivacyPolicyRoutePage() {
	return <LegalDocumentPage document={PRIVACY_POLICY_DOCUMENT} />;
}
