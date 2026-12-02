import type { Context, MiddlewareHandler } from "hono";
import { auth, type Session, type User } from "@/lib/auth";
import type { Role } from "@/lib/auth-access";

export interface AuthVariables {
	user: User;
	session: Session["session"];
}

export type AuthEnv = {
	Variables: AuthVariables;
};

function isUserDeleted(user: User): boolean {
	const candidate = user as User & { deletedAt?: Date | string | null };
	return candidate.deletedAt !== null && candidate.deletedAt !== undefined;
}

function rejectInactiveUser(c: Context<AuthEnv>, user: User): Response | null {
	if (isUserDeleted(user)) {
		return c.json(
			{
				error: "Forbidden",
				message:
					"Akun ini telah dianonimkan secara permanen dan tidak dapat diakses.",
			},
			403,
		);
	}

	if (user.banned) {
		return c.json(
			{
				error: "Forbidden",
				message: user.banReason
					? `Akun Anda dinonaktifkan: ${user.banReason}`
					: "Akun Anda telah dinonaktifkan.",
			},
			403,
		);
	}

	return null;
}

async function resolveActiveSession(
	c: Context<AuthEnv>,
): Promise<{ ok: true; user: User } | { ok: false; response: Response }> {
	const existingUser = c.get("user");
	if (existingUser) {
		const rejection = rejectInactiveUser(c, existingUser);
		if (rejection) return { ok: false, response: rejection };
		return { ok: true, user: existingUser };
	}

	const session = await auth.api.getSession({
		headers: c.req.raw.headers,
	});

	if (!session?.user) {
		return {
			ok: false,
			response: c.json(
				{
					error: "Unauthorized",
					message: "Autentikasi diperlukan untuk mengakses resource ini.",
				},
				401,
			),
		};
	}

	const rejection = rejectInactiveUser(c, session.user);
	if (rejection) {
		return { ok: false, response: rejection };
	}

	c.set("user", session.user);
	c.set("session", session.session);
	return { ok: true, user: session.user };
}

export const requireAuth: MiddlewareHandler<AuthEnv> = async (c, next) => {
	const resolved = await resolveActiveSession(c);
	if (!resolved.ok) {
		return resolved.response;
	}

	await next();
};

export const requireRole = (
	allowedRoles: Role[],
): MiddlewareHandler<AuthEnv> => {
	return async (c, next) => {
		const resolved = await resolveActiveSession(c);
		if (!resolved.ok) {
			return resolved.response;
		}

		const userRole = (resolved.user.role as Role) || "customer";
		const isSuperAdmin = userRole === "admin";
		const hasPermission = allowedRoles.includes(userRole) || isSuperAdmin;

		if (!hasPermission) {
			return c.json(
				{
					error: "Forbidden",
					message: `Akses ditolak: role '${userRole}' tidak memiliki izin yang cukup. Dibutuhkan salah satu dari: [${allowedRoles.join(", ")}].`,
				},
				403,
			);
		}

		await next();
	};
};
