import { isStaffRole } from "@/lib/auth-access";

/**
 * Restricts post-login redirects to same-origin relative paths to prevent open-redirect & javascript: XSS.
 */
export function sanitizeRedirectPath(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed.startsWith("/")) return undefined;
	if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return undefined;
	for (let i = 0; i < trimmed.length; i += 1) {
		const code = trimmed.charCodeAt(i);
		if (code < 0x20 || code === 0x7f) {
			return undefined;
		}
	}
	return trimmed;
}

/**
 * Returns true if a sanitized relative path targets the `/admin` operational portal.
 */
export function isAdminRedirectPath(path: string): boolean {
	return (
		path === "/admin" ||
		path.startsWith("/admin/") ||
		path.startsWith("/admin?") ||
		path.startsWith("/admin#")
	);
}

/**
 * Resolves the post-login destination based on user role and optional redirect parameter.
 * Non-customer staff roles are directed to `/admin` unless an explicit `/admin` subpath is requested.
 */
export function resolvePostLoginRedirect({
	role,
	redirect,
}: {
	role?: string | null;
	redirect?: unknown;
}): string {
	const sanitized = sanitizeRedirectPath(redirect);
	const safeRedirect =
		sanitized && !sanitized.startsWith("/auth/") ? sanitized : undefined;

	if (isStaffRole(role)) {
		if (safeRedirect && isAdminRedirectPath(safeRedirect)) {
			return safeRedirect;
		}
		return "/admin";
	}

	return safeRedirect ?? "/";
}
