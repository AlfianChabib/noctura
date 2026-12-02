import {
	and,
	asc,
	count,
	desc,
	eq,
	gt,
	ilike,
	inArray,
	isNotNull,
	isNull,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import { type Database, db } from "@/db";
import { adminAuditLogs, sessions, users } from "@/db/schema/auth";
import { orders } from "@/db/schema/orders";
import { STAFF_ROLES } from "@/lib/auth-access";
import {
	buildPaginationMeta,
	escapeLikePattern,
} from "@/server/lib/query-utils";
import type {
	AdminSecurityAuditLogDto,
	AdminUserRowDto,
	AdminUsersAuditResponse,
	AdminUsersListQuery,
	AdminUsersListResponse,
	ImpersonationSessionAuditDto,
} from "@/shared/schemas/admin-users";

export interface UserAdminService {
	listAdminUsers(query: AdminUsersListQuery): Promise<AdminUsersListResponse>;
	listSecurityAuditTrail(limit?: number): Promise<AdminUsersAuditResponse>;
}

export interface UserAdminServiceDeps {
	database?: Database;
	now?: () => Date;
}

export function createUserAdminService(
	deps: UserAdminServiceDeps = {},
): UserAdminService {
	const database = deps.database ?? db;
	const now = deps.now ?? (() => new Date());

	return {
		async listAdminUsers(
			query: AdminUsersListQuery,
		): Promise<AdminUsersListResponse> {
			const currentTime = now();
			const conditions: SQL[] = [];

			if (query.role !== "all") {
				conditions.push(eq(users.role, query.role));
			}

			if (query.emailVerified === "verified") {
				conditions.push(eq(users.emailVerified, true));
			} else if (query.emailVerified === "unverified") {
				conditions.push(eq(users.emailVerified, false));
			}

			if (query.banStatus === "active") {
				conditions.push(eq(users.banned, false), isNull(users.deletedAt));
			} else if (query.banStatus === "banned") {
				conditions.push(eq(users.banned, true), isNull(users.deletedAt));
			} else if (query.banStatus === "anonymized") {
				conditions.push(isNotNull(users.deletedAt));
			}

			if (query.search) {
				const pattern = `%${escapeLikePattern(query.search)}%`;
				const searchExpr = or(
					ilike(users.name, pattern),
					ilike(users.email, pattern),
					ilike(users.phone, pattern),
				);
				if (searchExpr) conditions.push(searchExpr);
			}

			const whereClause =
				conditions.length > 0 ? and(...conditions) : undefined;
			const offset = (query.page - 1) * query.limit;

			const orderCountExpr = sql<number>`coalesce((select count(*)::int from ${orders} where ${orders.userId} = ${users.id}), 0)`;
			const activeImpersonationExpr = sql<number>`coalesce((select count(*)::int from ${sessions} where ${sessions.userId} = ${users.id} and ${sessions.impersonatedBy} is not null and ${sessions.expiresAt} > ${currentTime.toISOString()}::timestamptz), 0)`;

			const orderByExpr = (() => {
				switch (query.sort) {
					case "created_asc":
						return [asc(users.createdAt)];
					case "name_asc":
						return [asc(users.name), desc(users.createdAt)];
					case "name_desc":
						return [desc(users.name), desc(users.createdAt)];
					case "orders_desc":
						return [desc(orderCountExpr), desc(users.createdAt)];
					case "role_asc":
						return [asc(users.role), desc(users.createdAt)];
					default:
						return [desc(users.createdAt)];
				}
			})();

			const [
				rows,
				countRows,
				totalRows,
				staffRows,
				bannedRows,
				unverifiedRows,
				activeImpRows,
			] = await Promise.all([
				database
					.select({
						id: users.id,
						name: users.name,
						email: users.email,
						emailVerified: users.emailVerified,
						image: users.image,
						phone: users.phone,
						role: users.role,
						banned: users.banned,
						banReason: users.banReason,
						banExpires: users.banExpires,
						deletedAt: users.deletedAt,
						createdAt: users.createdAt,
						orderCount: orderCountExpr,
						activeImpersonationCount: activeImpersonationExpr,
					})
					.from(users)
					.where(whereClause)
					.orderBy(...orderByExpr)
					.limit(query.limit)
					.offset(offset),
				database.select({ count: count() }).from(users).where(whereClause),
				database.select({ count: count() }).from(users),
				database
					.select({ count: count() })
					.from(users)
					.where(
						and(inArray(users.role, [...STAFF_ROLES]), isNull(users.deletedAt)),
					),
				database
					.select({ count: count() })
					.from(users)
					.where(and(eq(users.banned, true), isNull(users.deletedAt))),
				database
					.select({ count: count() })
					.from(users)
					.where(and(eq(users.emailVerified, false), isNull(users.deletedAt))),
				database
					.select({ count: count() })
					.from(sessions)
					.where(
						and(
							isNotNull(sessions.impersonatedBy),
							gt(sessions.expiresAt, currentTime),
						),
					),
			]);

			const total = Number(countRows[0]?.count ?? 0);
			const items: AdminUserRowDto[] = rows.map((row) => ({
				id: row.id,
				name: row.name,
				email: row.email,
				emailVerified: row.emailVerified,
				image: row.image,
				phone: row.phone,
				role: row.role,
				banned: row.banned,
				banReason: row.banReason,
				banExpires: row.banExpires ? row.banExpires.toISOString() : null,
				deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
				createdAt: row.createdAt.toISOString(),
				orderCount: Number(row.orderCount ?? 0),
				activeImpersonationCount: Number(row.activeImpersonationCount ?? 0),
			}));

			return {
				items,
				summary: {
					totalUsers: Number(totalRows[0]?.count ?? 0),
					staffCount: Number(staffRows[0]?.count ?? 0),
					bannedCount: Number(bannedRows[0]?.count ?? 0),
					unverifiedCount: Number(unverifiedRows[0]?.count ?? 0),
					activeImpersonationsCount: Number(activeImpRows[0]?.count ?? 0),
				},
				pagination: buildPaginationMeta(query.page, query.limit, total),
			};
		},

		async listSecurityAuditTrail(limit = 30): Promise<AdminUsersAuditResponse> {
			const currentTime = now();
			const safeLimit = Math.min(100, Math.max(1, limit));

			const [activeSessions, logRows] = await Promise.all([
				database
					.select({
						sessionId: sessions.id,
						targetUserId: sessions.userId,
						targetUserName: users.name,
						targetUserEmail: users.email,
						impersonatedBy: sessions.impersonatedBy,
						ipAddress: sessions.ipAddress,
						userAgent: sessions.userAgent,
						createdAt: sessions.createdAt,
						expiresAt: sessions.expiresAt,
					})
					.from(sessions)
					.innerJoin(users, eq(sessions.userId, users.id))
					.where(
						and(
							isNotNull(sessions.impersonatedBy),
							gt(sessions.expiresAt, currentTime),
						),
					)
					.orderBy(desc(sessions.createdAt)),
				database
					.select()
					.from(adminAuditLogs)
					.orderBy(desc(adminAuditLogs.createdAt))
					.limit(safeLimit),
			]);

			const userIds = new Set<string>();
			for (const s of activeSessions) {
				if (s.impersonatedBy) userIds.add(s.impersonatedBy);
			}
			for (const l of logRows) {
				if (l.actorId) userIds.add(l.actorId);
				if (l.targetUserId) userIds.add(l.targetUserId);
			}

			const userIdList = [...userIds];
			const userLookup = new Map<string, { name: string; email: string }>();
			if (userIdList.length > 0) {
				const resolvedUsers = await database
					.select({ id: users.id, name: users.name, email: users.email })
					.from(users)
					.where(inArray(users.id, userIdList));
				for (const u of resolvedUsers) {
					userLookup.set(u.id, { name: u.name, email: u.email });
				}
			}

			const activeImpersonations: ImpersonationSessionAuditDto[] =
				activeSessions
					.filter((s): s is typeof s & { impersonatedBy: string } =>
						Boolean(s.impersonatedBy),
					)
					.map((s) => {
						const actor = userLookup.get(s.impersonatedBy);
						return {
							sessionId: s.sessionId,
							targetUserId: s.targetUserId,
							targetUserName: s.targetUserName,
							targetUserEmail: s.targetUserEmail,
							impersonatedBy: s.impersonatedBy,
							actorName: actor?.name ?? null,
							actorEmail: actor?.email ?? null,
							ipAddress: s.ipAddress,
							userAgent: s.userAgent,
							createdAt: s.createdAt.toISOString(),
							expiresAt: s.expiresAt.toISOString(),
						};
					});

			const auditLogs: AdminSecurityAuditLogDto[] = logRows.map((l) => {
				const actor = l.actorId ? userLookup.get(l.actorId) : undefined;
				const target = l.targetUserId
					? userLookup.get(l.targetUserId)
					: undefined;
				return {
					id: l.id,
					actorId: l.actorId,
					actorName: actor?.name ?? null,
					actorEmail: actor?.email ?? null,
					targetUserId: l.targetUserId,
					targetUserName: target?.name ?? null,
					targetUserEmail: target?.email ?? null,
					action: l.action,
					details: l.details,
					ipAddress: l.ipAddress,
					userAgent: l.userAgent,
					createdAt: l.createdAt.toISOString(),
				};
			});

			return {
				activeImpersonations,
				auditLogs,
			};
		},
	};
}

export const userAdminService = createUserAdminService();
