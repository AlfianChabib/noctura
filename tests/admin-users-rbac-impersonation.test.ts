import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { eq, inArray } from "drizzle-orm";
import { Hono, type MiddlewareHandler } from "hono";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImpersonationBannerView } from "@/components/auth/impersonation-banner";
import { db } from "@/db";
import {
	accounts,
	adminAuditLogs,
	sessions,
	userConsents,
	users,
} from "@/db/schema/auth";
import { auth } from "@/lib/auth";
import type { Role } from "@/lib/auth-access";
import {
	toAdminUsersQuery,
	validateAdminUsersSearch,
} from "@/lib/params/admin-users";
import { app as mainApp } from "@/server/app";
import { type AuthEnv, requireRole } from "@/server/middleware/auth";
import { errorHandler } from "@/server/middleware/error-handler";
import { createAdminUsersRoute } from "@/server/routes/admin-users";
import type { UserAdminService } from "@/server/services/user-admin.service";
import {
	type AdminUsersAuditResponse,
	type AdminUsersListResponse,
	BAN_DURATION_SECONDS,
	userBanFormSchema,
	userRoleFormSchema,
} from "@/shared/schemas/admin-users";
import { ACTIVE_PRIVACY_POLICY_VERSION } from "@/shared/schemas/privacy";

function extractCookieHeader(res: Response): string {
	const setCookies =
		typeof res.headers.getSetCookie === "function"
			? res.headers.getSetCookie()
			: [];
	const fallback = res.headers.get("set-cookie");
	const rawList =
		setCookies.length > 0 ? setCookies : fallback ? [fallback] : [];

	const cookieMap = new Map<string, string>();
	for (const raw of rawList) {
		const firstPart = raw.split(";")[0]?.trim();
		if (!firstPart) continue;
		const eqIdx = firstPart.indexOf("=");
		if (eqIdx <= 0) continue;
		const name = firstPart.slice(0, eqIdx).trim();
		const value = firstPart.slice(eqIdx + 1).trim();
		if (!value) {
			cookieMap.delete(name);
		} else {
			cookieMap.set(name, value);
		}
	}
	return [...cookieMap.entries()]
		.map(([name, value]) => `${name}=${value}`)
		.join("; ");
}

test("TASK-605: Admin users search params and role/ban form schemas validate rules", async () => {
	const parsed = await validateAdminUsersSearch["~standard"].validate({
		search: "  alya@noctura.id ",
		role: "cs_staff",
		emailVerified: "verified",
		banStatus: "active",
		sort: "orders_desc",
		page: "2",
		limit: "500",
	});
	assert.equal("value" in parsed, true);
	if (!("value" in parsed)) return;

	const filter = toAdminUsersQuery(parsed.value);
	assert.equal(filter.search, "alya@noctura.id");
	assert.equal(filter.role, "cs_staff");
	assert.equal(filter.emailVerified, "verified");
	assert.equal(filter.banStatus, "active");
	assert.equal(filter.sort, "orders_desc");
	assert.equal(filter.page, 2);
	assert.equal(filter.limit, 100);

	assert.equal(
		userRoleFormSchema.safeParse({ role: "warehouse_staff" }).success,
		true,
	);
	assert.equal(
		userRoleFormSchema.safeParse({ role: "super_hacker" }).success,
		false,
	);

	assert.equal(
		userBanFormSchema.safeParse({
			banReason: "abc",
			durationPreset: "7d",
		}).success,
		false,
	);
	assert.equal(
		userBanFormSchema.safeParse({
			banReason: "Penyalahgunaan voucher berulang",
			durationPreset: "30d",
		}).success,
		true,
	);
	assert.equal(BAN_DURATION_SECONDS["24h"], 86_400);
	assert.equal(BAN_DURATION_SECONDS.permanent, undefined);
});

test("TASK-605: ImpersonationBannerView renders yellow warning banner and stop button", () => {
	const html = renderToStaticMarkup(
		createElement(ImpersonationBannerView, {
			userName: "Alya Customer",
			userEmail: "alya@noctura.id",
			impersonatedBy: "admin-uuid-001",
			isPending: false,
			onStopImpersonation: () => {},
		}),
	);

	assert.equal(html.includes("bg-amber-300"), true);
	assert.equal(html.includes("[IMPERSONATION SESSION ACTIVE]"), true);
	assert.equal(html.includes("Alya Customer (alya@noctura.id)"), true);
	assert.equal(html.includes("admin-uuid-001"), true);
	assert.equal(html.includes("Akhiri Impersonasi"), true);
});

test("TASK-605: RBAC guards block non-admin roles from /api/admin/users and /api/admin/users/audit", async () => {
	const unauthList = await mainApp.request("/api/admin/users");
	assert.equal(unauthList.status, 401);

	const unauthAudit = await mainApp.request("/api/admin/users/audit");
	assert.equal(unauthAudit.status, 401);

	const stubService: UserAdminService = {
		async listAdminUsers() {
			return {
				items: [],
				summary: {
					totalUsers: 0,
					staffCount: 0,
					bannedCount: 0,
					unverifiedCount: 0,
					activeImpersonationsCount: 0,
				},
				pagination: {
					page: 1,
					limit: 20,
					total: 0,
					totalPages: 0,
					hasNextPage: false,
					hasPrevPage: false,
				},
			};
		},
		async listSecurityAuditTrail() {
			return { activeImpersonations: [], auditLogs: [] };
		},
	};

	const nonAdminRoles: Role[] = [
		"customer",
		"warehouse_staff",
		"cs_staff",
		"merchandiser",
	];

	for (const role of nonAdminRoles) {
		const middleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
			c.set("user", {
				id: "00000000-0000-4000-8000-000000000101",
				role,
				banned: false,
			} as AuthEnv["Variables"]["user"]);
			return requireRole(["admin"])(c, next);
		};

		const restrictedApp = new Hono().onError(errorHandler).route(
			"/api/admin/users",
			createAdminUsersRoute({
				service: stubService,
				adminAuthMiddleware: middleware,
			}),
		);

		const resList = await restrictedApp.request("/api/admin/users");
		assert.equal(
			resList.status,
			403,
			`Role ${role} must be rejected from /api/admin/users`,
		);

		const resAudit = await restrictedApp.request("/api/admin/users/audit");
		assert.equal(
			resAudit.status,
			403,
			`Role ${role} must be rejected from /api/admin/users/audit`,
		);
	}
});

test("TASK-605 (Live PostgreSQL + Better Auth): Super Admin setRole, banUser session revocation, impersonation audit, and stopImpersonating", async (t) => {
	if (!process.env.DATABASE_URL) {
		t.skip("DATABASE_URL not configured");
		return;
	}

	const suffix = crypto.randomUUID().slice(0, 8);
	const adminEmail = `admin-605-${suffix}@noctura.id`;
	const targetEmail = `target-605-${suffix}@noctura.id`;
	const password = `Noctura605!${suffix}`;
	const consentHeader = JSON.stringify({
		privacy_policy: true,
		terms: true,
		marketing_email: false,
		marketing_wa: false,
		policyVersion: ACTIVE_PRIVACY_POLICY_VERSION,
	});

	const [adminSignUp, targetSignUp] = await Promise.all([
		auth.api.signUpEmail({
			body: { name: "Admin 605", email: adminEmail, password },
			headers: new Headers({ "x-privacy-consents": consentHeader }),
		}),
		auth.api.signUpEmail({
			body: { name: "Target Customer 605", email: targetEmail, password },
			headers: new Headers({ "x-privacy-consents": consentHeader }),
		}),
	]);

	const adminId = adminSignUp.user.id;
	const targetId = targetSignUp.user.id;
	const testUserIds = [adminId, targetId];

	try {
		await Promise.all([
			db
				.update(users)
				.set({ emailVerified: true, role: "admin" })
				.where(eq(users.id, adminId)),
			db
				.update(users)
				.set({ emailVerified: true, role: "customer", phone: "+62812345605" })
				.where(eq(users.id, targetId)),
		]);

		// Sign in as admin and target customer
		const [adminSignInRes, targetSignInRes] = await Promise.all([
			mainApp.request("/api/auth/sign-in/email", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email: adminEmail, password }),
			}),
			mainApp.request("/api/auth/sign-in/email", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email: targetEmail, password }),
			}),
		]);
		assert.equal(adminSignInRes.status, 200);
		assert.equal(targetSignInRes.status, 200);

		const adminCookie = extractCookieHeader(adminSignInRes);
		const targetCookie = extractCookieHeader(targetSignInRes);
		assert.ok(adminCookie, "Admin cookie must be issued");
		assert.ok(targetCookie, "Target cookie must be issued");

		// 1. Customer cannot call Better Auth admin set-role or Hono /api/admin/users
		const customerSetRoleRes = await mainApp.request(
			"/api/auth/admin/set-role",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "http://localhost:3000",
					Cookie: targetCookie,
				},
				body: JSON.stringify({ userId: targetId, role: "admin" }),
			},
		);
		assert.equal(customerSetRoleRes.status, 403);

		const customerUsersRes = await mainApp.request("/api/admin/users", {
			headers: { Cookie: targetCookie },
		});
		assert.equal(customerUsersRes.status, 403);

		// 2. Super Admin sets role -> cs_staff, then restores -> customer
		const setRoleRes = await mainApp.request("/api/auth/admin/set-role", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: "http://localhost:3000",
				Cookie: adminCookie,
			},
			body: JSON.stringify({ userId: targetId, role: "cs_staff" }),
		});
		assert.equal(setRoleRes.status, 200);

		const [updatedTarget] = await db
			.select({ role: users.role })
			.from(users)
			.where(eq(users.id, targetId))
			.limit(1);
		assert.equal(updatedTarget.role, "cs_staff");

		await mainApp.request("/api/auth/admin/set-role", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: "http://localhost:3000",
				Cookie: adminCookie,
			},
			body: JSON.stringify({ userId: targetId, role: "customer" }),
		});

		// 3. Super Admin starts impersonation -> sessions.impersonatedBy = adminId & audit log created
		const impStartRes = await mainApp.request(
			"/api/auth/admin/impersonate-user",
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: "http://localhost:3000",
					Cookie: adminCookie,
					"cf-connecting-ip": "203.0.113.88",
				},
				body: JSON.stringify({ userId: targetId }),
			},
		);
		assert.equal(impStartRes.status, 200);
		const impCookie = extractCookieHeader(impStartRes);
		assert.ok(impCookie, "Impersonation response must issue cookies");

		const impSessions = await db
			.select()
			.from(sessions)
			.where(eq(sessions.userId, targetId));
		assert.ok(
			impSessions.some((s) => s.impersonatedBy === adminId),
			"sessions.impersonatedBy must record adminId",
		);

		// Verify /api/admin/users & /api/admin/users/audit as Super Admin
		const adminListRes = await mainApp.request(
			`/api/admin/users?search=${encodeURIComponent(targetEmail)}`,
			{
				headers: { Cookie: adminCookie },
			},
		);
		assert.equal(adminListRes.status, 200);
		const adminListBody = (await adminListRes.json()) as AdminUsersListResponse;
		assert.equal(adminListBody.items.length, 1);
		assert.equal(adminListBody.items[0].email, targetEmail);
		assert.equal(adminListBody.items[0].activeImpersonationCount >= 1, true);

		const auditBeforeStopRes = await mainApp.request("/api/admin/users/audit", {
			headers: { Cookie: adminCookie },
		});
		assert.equal(auditBeforeStopRes.status, 200);
		const auditBeforeStop =
			(await auditBeforeStopRes.json()) as AdminUsersAuditResponse;
		assert.ok(
			auditBeforeStop.activeImpersonations.some(
				(s) => s.targetUserId === targetId && s.impersonatedBy === adminId,
			),
			"Active impersonation must appear in audit endpoint",
		);
		assert.ok(
			auditBeforeStop.auditLogs.some(
				(l) =>
					l.action === "impersonate_start" &&
					l.actorId === adminId &&
					l.targetUserId === targetId,
			),
			"impersonate_start must appear in admin_audit_logs",
		);

		// Stop impersonation
		const impStopRes = await mainApp.request(
			"/api/auth/admin/stop-impersonating",
			{
				method: "POST",
				headers: {
					Origin: "http://localhost:3000",
					Cookie: impCookie,
				},
			},
		);
		assert.equal(impStopRes.status, 200);

		const stopAuditRows = await db
			.select()
			.from(adminAuditLogs)
			.where(eq(adminAuditLogs.actorId, adminId));
		assert.ok(
			stopAuditRows.some((r) => r.action === "impersonate_stop"),
			"impersonate_stop must be persisted in admin_audit_logs",
		);

		// 4. Super Admin bans target user -> existing sessions severed immediately & new login rejected
		const banRes = await mainApp.request("/api/auth/admin/ban-user", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: "http://localhost:3000",
				Cookie: adminCookie,
			},
			body: JSON.stringify({
				userId: targetId,
				banReason: "Terindikasi transaksi penipuan",
				banExpiresIn: 86_400,
			}),
		});
		assert.equal(banRes.status, 200);

		const remainingTargetSessions = await db
			.select()
			.from(sessions)
			.where(eq(sessions.userId, targetId));
		assert.equal(
			remainingTargetSessions.length,
			0,
			"All sessions of banned user must be terminated immediately",
		);

		// Existing target cookie is now unauthorized
		const revokedSessionRes = await mainApp.request("/api/auth-guard/me", {
			headers: { Cookie: targetCookie },
		});
		assert.equal(revokedSessionRes.status, 401);

		// Banned user cannot log in again
		const bannedSignInRes = await mainApp.request("/api/auth/sign-in/email", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: targetEmail, password }),
		});
		assert.equal(bannedSignInRes.status, 403);

		// Unban restores login ability
		const unbanRes = await mainApp.request("/api/auth/admin/unban-user", {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Origin: "http://localhost:3000",
				Cookie: adminCookie,
			},
			body: JSON.stringify({ userId: targetId }),
		});
		assert.equal(unbanRes.status, 200);

		const postUnbanSignInRes = await mainApp.request(
			"/api/auth/sign-in/email",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email: targetEmail, password }),
			},
		);
		assert.equal(postUnbanSignInRes.status, 200);
	} finally {
		await db
			.delete(adminAuditLogs)
			.where(inArray(adminAuditLogs.actorId, testUserIds));
		await db
			.delete(adminAuditLogs)
			.where(inArray(adminAuditLogs.targetUserId, testUserIds));
		await db
			.delete(userConsents)
			.where(inArray(userConsents.userId, testUserIds));
		await db.delete(sessions).where(inArray(sessions.userId, testUserIds));
		await db.delete(accounts).where(inArray(accounts.userId, testUserIds));
		await db.delete(users).where(inArray(users.id, testUserIds));
	}
});
