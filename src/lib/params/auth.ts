import { sanitizeRedirectPath } from "@/shared/utils/redirect";

export interface LoginSearchParams {
	redirect?: string;
	mode?: "signin" | "register";
}

export function validateLoginSearch(
	search: Record<string, unknown>,
): LoginSearchParams {
	return {
		redirect: sanitizeRedirectPath(search.redirect),
		mode: search.mode === "register" ? "register" : "signin",
	};
}
