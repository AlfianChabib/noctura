import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";
import { PRIVACY_POLICY_DOCUMENT } from "@/data/legal-documents";
import { getBaseUrl } from "@/lib/api-client";
import { buildPrivacyPolicyHeadMetadata } from "@/lib/seo/storefront-seo";

export const Route = createFileRoute("/privacy-policy")({
	head: () => buildPrivacyPolicyHeadMetadata(getBaseUrl()),
	component: PrivacyPolicyRoutePage,
});

function PrivacyPolicyRoutePage() {
	return <LegalDocumentPage document={PRIVACY_POLICY_DOCUMENT} />;
}
