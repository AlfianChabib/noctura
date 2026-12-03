import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { adminAuditLogs, users } from "@/db/schema/auth";
import { isAnonymizedEmail } from "@/server/lib/anonymization-helpers";
import {
	formatSafeErrorForLog,
	redactUrlToken,
} from "@/server/lib/log-sanitizer";
import {
	extractRequestAuditMetadata,
	parseRegistrationConsentsHeader,
	REGISTRATION_CONSENTS_HEADER,
} from "@/server/lib/privacy-helpers";
import { emailOrchestrator } from "@/server/services/email/email-orchestrator";
import { privacyService } from "@/server/services/privacy.service";
import { ac, roles } from "./auth-access";

export function resolveUseSecureCookies(
	nodeEnv = process.env.NODE_ENV,
	betterAuthUrl = process.env.BETTER_AUTH_URL,
): boolean {
	return (
		nodeEnv === "production" ||
		Boolean(betterAuthUrl?.trim().toLowerCase().startsWith("https://"))
	);
}

export const AUTH_DEFAULT_COOKIE_ATTRIBUTES = {
	httpOnly: true,
	sameSite: "lax" as const,
};

export const auth = betterAuth({
	baseURL:
		process.env.BETTER_AUTH_URL ||
		(process.env.NODE_ENV === "production"
			? undefined
			: "http://localhost:3000"),
	secret: process.env.BETTER_AUTH_SECRET,
	database: drizzleAdapter(db, {
		provider: "pg",
		usePlural: true,
		schema,
	}),
	advanced: {
		useSecureCookies: resolveUseSecureCookies(),
		defaultCookieAttributes: AUTH_DEFAULT_COOKIE_ATTRIBUTES,
		database: {
			generateId: "uuid",
			// @better-auth/drizzle-adapter passes SQL chunks to db.query.*.findFirst,
			// which throws `Unknown relational filter field: "queryChunks"` on drizzle-orm v1 RQB v2.
			joins: false,
		},
	},
	user: {
		additionalFields: {
			phone: {
				type: "string",
				required: false,
			},
			deletedAt: {
				type: "date",
				required: false,
			},
		},
	},
	emailAndPassword: {
		enabled: true,
		requireEmailVerification: true,
		sendResetPassword: async ({ user, url }) => {
			const resendApiKey = process.env.RESEND_API_KEY?.trim();
			if (!resendApiKey) {
				if (process.env.NODE_ENV === "development") {
					console.info(
						`[Better Auth] Reset password delivery skipped in development (userId=${user.id}, url=${redactUrlToken(url)})`,
					);
				} else {
					console.error(
						"[Better Auth] RESEND_API_KEY missing: password reset email could not be dispatched.",
					);
				}
				return;
			}
			// Await completion so Cloudflare Workers (`workerd`) does not cancel the fetch when the response finishes.
			await emailOrchestrator.onPasswordResetRequested({
				userId: user.id,
				email: user.email,
				name: user.name || "Pelanggan Noctura",
				resetUrl: url,
			});
		},
	},
	emailVerification: {
		sendVerificationEmail: async ({ user, url, token }) => {
			const resendApiKey = process.env.RESEND_API_KEY?.trim();
			if (!resendApiKey) {
				if (process.env.NODE_ENV === "development") {
					console.info(
						`[Better Auth] Verification email delivery skipped in development (userId=${user.id}, url=${redactUrlToken(url)})`,
					);
				} else {
					console.error(
						"[Better Auth] RESEND_API_KEY missing: verification email could not be dispatched.",
					);
				}
				return;
			}
			// Await completion so Cloudflare Workers (`workerd`) does not cancel the fetch when the response finishes.
			await emailOrchestrator.onUserRegistered({
				userId: user.id,
				email: user.email,
				name: user.name || "Pelanggan Noctura",
				verificationUrl: url,
				idempotencySuffix: token ? token.slice(-16) : undefined,
			});
		},
		sendOnSignUp: true,
	},
	socialProviders: {
		google: {
			clientId: process.env.GOOGLE_CLIENT_ID || "",
			clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
			enabled: Boolean(
				process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET,
			),
		},
	},
	plugins: [
		admin({
			ac,
			roles,
			defaultRole: "customer",
			adminRoles: ["admin"],
		}),
		tanstackStartCookies(),
	],
	databaseHooks: {
		session: {
			create: {
				before: async (session) => {
					const [userRow] = await db
						.select({
							deletedAt: users.deletedAt,
							banned: users.banned,
							banExpires: users.banExpires,
						})
						.from(users)
						.where(eq(users.id, session.userId))
						.limit(1);

					if (!userRow || userRow.deletedAt !== null) {
						throw new APIError("FORBIDDEN", {
							message:
								"Akun ini telah dianonimkan secara permanen dan tidak dapat digunakan untuk login.",
						});
					}

					if (
						userRow.banned &&
						(!userRow.banExpires || userRow.banExpires.getTime() > Date.now())
					) {
						throw new APIError("FORBIDDEN", {
							message: "Akun Anda telah dinonaktifkan.",
						});
					}
				},
			},
		},
	},
	hooks: {
		before: createAuthMiddleware(async (ctx) => {
			if (ctx.path.startsWith("/sign-in")) {
				const bodyEmail =
					ctx.body &&
					typeof ctx.body === "object" &&
					"email" in ctx.body &&
					typeof ctx.body.email === "string"
						? ctx.body.email.trim().toLowerCase()
						: null;

				if (bodyEmail) {
					if (isAnonymizedEmail(bodyEmail)) {
						throw new APIError("FORBIDDEN", {
							message:
								"Akun ini telah dianonimkan secara permanen dan tidak dapat digunakan untuk login.",
						});
					}
					const [existingUser] = await db
						.select({ deletedAt: users.deletedAt })
						.from(users)
						.where(eq(users.email, bodyEmail))
						.limit(1);

					if (existingUser?.deletedAt !== null && existingUser !== undefined) {
						throw new APIError("FORBIDDEN", {
							message:
								"Akun ini telah dianonimkan secara permanen dan tidak dapat digunakan untuk login.",
						});
					}
				}
				return;
			}

			if (ctx.path !== "/sign-up/email") {
				return;
			}
			const rawConsents = ctx.headers?.get(REGISTRATION_CONSENTS_HEADER);
			if (rawConsents !== null && rawConsents !== undefined) {
				const parsed = parseRegistrationConsentsHeader(rawConsents);
				if (!parsed.ok) {
					throw new APIError("BAD_REQUEST", { message: parsed.message });
				}
			}
		}),
		after: createAuthMiddleware(async (ctx) => {
			if (
				ctx.path === "/admin/set-role" ||
				ctx.path === "/admin/ban-user" ||
				ctx.path === "/admin/unban-user" ||
				ctx.path === "/admin/impersonate-user" ||
				ctx.path === "/admin/stop-impersonating"
			) {
				try {
					const returned = ctx.context.returned as
						| {
								user?: {
									id?: string;
									email?: string;
									role?: string;
									banReason?: string | null;
									banExpires?: Date | string | null;
								};
								session?: {
									id?: string;
									impersonatedBy?: string | null;
								};
						  }
						| undefined;

					if (
						returned &&
						!(returned instanceof Error) &&
						(returned.user || returned.session)
					) {
						const auditMeta = extractRequestAuditMetadata(ctx.headers);
						const actorFromSession = ctx.context.session?.user?.id ?? null;

						if (ctx.path === "/admin/impersonate-user") {
							const actorId =
								returned.session?.impersonatedBy ?? actorFromSession;
							const targetUserId = returned.user?.id ?? null;
							await db.insert(adminAuditLogs).values({
								actorId,
								targetUserId,
								action: "impersonate_start",
								details: {
									impersonationSessionId: returned.session?.id ?? null,
									targetEmail: returned.user?.email ?? null,
									targetRole: returned.user?.role ?? null,
								},
								ipAddress: auditMeta.ipAddress,
								userAgent: auditMeta.userAgent,
							});
						} else if (ctx.path === "/admin/stop-impersonating") {
							await db.insert(adminAuditLogs).values({
								actorId: returned.user?.id ?? actorFromSession,
								targetUserId: null,
								action: "impersonate_stop",
								details: {
									restoredAdminSessionId: returned.session?.id ?? null,
								},
								ipAddress: auditMeta.ipAddress,
								userAgent: auditMeta.userAgent,
							});
						} else if (ctx.path === "/admin/set-role") {
							await db.insert(adminAuditLogs).values({
								actorId: actorFromSession,
								targetUserId: returned.user?.id ?? null,
								action: "set_role",
								details: {
									newRole: returned.user?.role ?? null,
									targetEmail: returned.user?.email ?? null,
								},
								ipAddress: auditMeta.ipAddress,
								userAgent: auditMeta.userAgent,
							});
						} else if (ctx.path === "/admin/ban-user") {
							await db.insert(adminAuditLogs).values({
								actorId: actorFromSession,
								targetUserId: returned.user?.id ?? null,
								action: "ban_user",
								details: {
									banReason: returned.user?.banReason ?? null,
									banExpires: returned.user?.banExpires ?? null,
									targetEmail: returned.user?.email ?? null,
								},
								ipAddress: auditMeta.ipAddress,
								userAgent: auditMeta.userAgent,
							});
						} else if (ctx.path === "/admin/unban-user") {
							await db.insert(adminAuditLogs).values({
								actorId: actorFromSession,
								targetUserId: returned.user?.id ?? null,
								action: "unban_user",
								details: {
									targetEmail: returned.user?.email ?? null,
								},
								ipAddress: auditMeta.ipAddress,
								userAgent: auditMeta.userAgent,
							});
						}
					}
				} catch (err) {
					console.error(
						"[AuthAuditHook] Failed to persist admin audit log:",
						formatSafeErrorForLog(err),
					);
				}
				return;
			}

			if (ctx.path !== "/sign-up/email") {
				return;
			}
			const returned = ctx.context.returned as
				| { user?: { id?: string } }
				| undefined;
			if (!returned || returned instanceof Error) {
				return;
			}
			const createdUserId = returned.user?.id;
			const rawConsents = ctx.headers?.get(REGISTRATION_CONSENTS_HEADER);
			if (!createdUserId || !rawConsents) {
				return;
			}
			const parsed = parseRegistrationConsentsHeader(rawConsents);
			if (!parsed.ok) {
				return;
			}

			// Better Auth returns a synthetic random user ID for duplicate-email sign-ups
			// when `requireEmailVerification: true` to prevent email enumeration.
			const [persistedUser] = await db
				.select({ id: users.id })
				.from(users)
				.where(eq(users.id, createdUserId))
				.limit(1);
			if (!persistedUser) {
				return;
			}

			const auditMeta = extractRequestAuditMetadata(ctx.headers);
			await privacyService.recordConsents(
				persistedUser.id,
				{
					source: "registration",
					consents: parsed.choices,
				},
				auditMeta,
			);
		}),
	},
});

export type Auth = typeof auth;
export type Session = typeof auth.$Infer.Session;
export type User = typeof auth.$Infer.Session.user;
