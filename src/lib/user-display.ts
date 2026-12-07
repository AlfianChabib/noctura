import { sanitizeRedirectPath } from "@/shared/utils/redirect";

export interface StorefrontSessionUser {
	id?: string;
	name?: string | null;
	email: string;
	image?: string | null;
	role?: string | null;
}

export function getUserDisplayName(
	user: Pick<StorefrontSessionUser, "name" | "email">,
): string {
	const trimmedName = user.name?.trim();
	if (trimmedName && trimmedName.length > 0) {
		return trimmedName;
	}
	const localPart = user.email.split("@")[0]?.trim();
	return localPart && localPart.length > 0 ? localPart : "Account";
}

export function getUserInitials(
	name?: string | null,
	email?: string | null,
): string {
	const trimmedName = name?.trim();
	if (trimmedName && trimmedName.length > 0) {
		const parts = trimmedName.split(/\s+/).filter(Boolean);
		if (parts.length >= 2) {
			const first = parts[0]?.[0] ?? "";
			const last = parts[parts.length - 1]?.[0] ?? "";
			const combined = `${first}${last}`.toUpperCase();
			if (combined.length > 0) return combined;
		}
		return trimmedName.slice(0, 2).toUpperCase();
	}

	const localPart = email?.split("@")[0]?.trim();
	if (localPart && localPart.length > 0) {
		return localPart.slice(0, 2).toUpperCase();
	}

	return "U";
}

export function buildLoginRedirectHref(
	pathname: string,
	searchStr = "",
): string | undefined {
	const raw = `${pathname}${searchStr}`;
	const sanitized = sanitizeRedirectPath(raw);
	if (!sanitized || sanitized.startsWith("/auth/")) {
		return undefined;
	}
	return sanitized;
}
