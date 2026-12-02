import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { users } from "@/db/schema/auth";
import { isAnonymizedEmail } from "@/server/lib/anonymization-helpers";
import {
	extractRequestAuditMetadata,
	parseRegistrationConsentsHeader,
	REGISTRATION_CONSENTS_HEADER,
} from "@/server/lib/privacy-helpers";
import { emailOrchestrator } from "@/server/services/email/email-orchestrator";
import { privacyService } from "@/server/services/privacy.service";
import { ac, roles } from "./auth-access";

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
			if (
				process.env.NODE_ENV === "development" ||
				!process.env.RESEND_API_KEY
			) {
				console.log(
					`[Better Auth] Reset password link for ${user.email}: ${url}`,
				);
				return;
			}
			void emailOrchestrator.onPasswordResetRequested({
				userId: user.id,
				email: user.email,
				name: user.name || "Pelanggan Noctura",
				resetUrl: url,
			});
		},
	},
	emailVerification: {
		sendVerificationEmail: async ({ user, url }) => {
			if (
				process.env.NODE_ENV === "development" ||
				!process.env.RESEND_API_KEY
			) {
				console.log(
					`[Better Auth] Verification link for ${user.email}: ${url}`,
				);
				return;
			}
			void emailOrchestrator.onUserRegistered({
				userId: user.id,
				email: user.email,
				name: user.name || "Pelanggan Noctura",
				verificationUrl: url,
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

					if (userRow.banned) {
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
			if (ctx.path !== "/sign-up/email") {
				return;
			}
			const returned = ctx.context.returned as
				| { user?: { id?: string } }
				| undefined;
			const createdUserId = returned?.user?.id;
			const rawConsents = ctx.headers?.get(REGISTRATION_CONSENTS_HEADER);
			if (!createdUserId || !rawConsents) {
				return;
			}
			const parsed = parseRegistrationConsentsHeader(rawConsents);
			if (!parsed.ok) {
				return;
			}
			const auditMeta = extractRequestAuditMetadata(ctx.headers);
			await privacyService.recordConsents(
				createdUserId,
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
