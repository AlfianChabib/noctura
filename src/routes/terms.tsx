import { createFileRoute } from "@tanstack/react-router";
import { LegalDocumentPage } from "@/components/legal/legal-document-page";
import { TERMS_CONDITIONS_DOCUMENT } from "@/data/legal-documents";
import { getBaseUrl } from "@/lib/api-client";
import { buildTermsHeadMetadata } from "@/lib/seo/storefront-seo";

export const Route = createFileRoute("/terms")({
	head: () => buildTermsHeadMetadata(getBaseUrl()),
	component: TermsRoutePage,
});

function TermsRoutePage() {
	return <LegalDocumentPage document={TERMS_CONDITIONS_DOCUMENT} />;
}
