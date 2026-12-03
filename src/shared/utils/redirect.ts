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
