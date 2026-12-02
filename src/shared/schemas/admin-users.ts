import { z } from "zod";
import type { PaginationMeta } from "@/shared/types/pagination";

export const RBAC_ROLE_VALUES = [
	"customer",
	"warehouse_staff",
	"cs_staff",
	"merchandiser",
	"admin",
] as const;

export type RbacRoleValue = (typeof RBAC_ROLE_VALUES)[number];

export const ADMIN_USER_ROLE_FILTERS = ["all", ...RBAC_ROLE_VALUES] as const;
export type AdminUserRoleFilter = (typeof ADMIN_USER_ROLE_FILTERS)[number];

export const ADMIN_USER_EMAIL_FILTERS = [
	"all",
	"verified",
	"unverified",
] as const;
export type AdminUserEmailFilter = (typeof ADMIN_USER_EMAIL_FILTERS)[number];

export const ADMIN_USER_BAN_FILTERS = [
	"all",
	"active",
	"banned",
	"anonymized",
] as const;
export type AdminUserBanFilter = (typeof ADMIN_USER_BAN_FILTERS)[number];

export const ADMIN_USER_SORT_OPTIONS = [
	"created_desc",
	"created_asc",
	"name_asc",
	"name_desc",
	"orders_desc",
	"role_asc",
] as const;
export type AdminUserSortOption = (typeof ADMIN_USER_SORT_OPTIONS)[number];

export const DEFAULT_ADMIN_USERS_LIMIT = 20;
export const MAX_ADMIN_USERS_LIMIT = 100;

export const adminUsersListQuerySchema = z.object({
	search: z.string().trim().max(120).optional(),
	role: z.enum(ADMIN_USER_ROLE_FILTERS).default("all"),
	emailVerified: z.enum(ADMIN_USER_EMAIL_FILTERS).default("all"),
	banStatus: z.enum(ADMIN_USER_BAN_FILTERS).default("all"),
	sort: z.enum(ADMIN_USER_SORT_OPTIONS).default("created_desc"),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce
		.number()
		.int()
		.min(1)
		.max(MAX_ADMIN_USERS_LIMIT)
		.default(DEFAULT_ADMIN_USERS_LIMIT),
});

export type AdminUsersListQuery = z.infer<typeof adminUsersListQuerySchema>;

export const userRoleFormSchema = z.strictObject({
	role: z.enum(RBAC_ROLE_VALUES, {
		error: "Role RBAC tidak valid.",
	}),
});

export type UserRoleFormInput = z.infer<typeof userRoleFormSchema>;

export const BAN_DURATION_PRESETS = [
	"24h",
	"7d",
	"30d",
	"90d",
	"permanent",
] as const;

export type BanDurationPreset = (typeof BAN_DURATION_PRESETS)[number];

export const BAN_DURATION_SECONDS: Record<
	BanDurationPreset,
	number | undefined
> = {
	"24h": 24 * 60 * 60,
	"7d": 7 * 24 * 60 * 60,
	"30d": 30 * 24 * 60 * 60,
	"90d": 90 * 24 * 60 * 60,
	permanent: undefined,
};

export const userBanFormSchema = z.strictObject({
	banReason: z
		.string()
		.trim()
		.min(5, "Alasan pembekuan akun minimal 5 karakter.")
		.max(500, "Alasan pembekuan akun maksimal 500 karakter."),
	durationPreset: z.enum(BAN_DURATION_PRESETS, {
		error: "Pilihan durasi pembekuan tidak valid.",
	}),
});

export type UserBanFormInput = z.infer<typeof userBanFormSchema>;

export const ADMIN_AUDIT_ACTIONS = [
	"set_role",
	"ban_user",
	"unban_user",
	"impersonate_start",
	"impersonate_stop",
] as const;

export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export interface AdminUserRowDto {
	id: string;
	name: string;
	email: string;
	emailVerified: boolean;
	image: string | null;
	phone: string | null;
	role: string;
	banned: boolean;
	banReason: string | null;
	banExpires: string | null;
	deletedAt: string | null;
	createdAt: string;
	orderCount: number;
	activeImpersonationCount: number;
}

export interface AdminUsersSummaryDto {
	totalUsers: number;
	staffCount: number;
	bannedCount: number;
	unverifiedCount: number;
	activeImpersonationsCount: number;
}

export interface AdminUsersListResponse {
	items: AdminUserRowDto[];
	summary: AdminUsersSummaryDto;
	pagination: PaginationMeta;
}

export interface ImpersonationSessionAuditDto {
	sessionId: string;
	targetUserId: string;
	targetUserName: string;
	targetUserEmail: string;
	impersonatedBy: string;
	actorName: string | null;
	actorEmail: string | null;
	ipAddress: string | null;
	userAgent: string | null;
	createdAt: string;
	expiresAt: string;
}

export interface AdminSecurityAuditLogDto {
	id: string;
	actorId: string | null;
	actorName: string | null;
	actorEmail: string | null;
	targetUserId: string | null;
	targetUserName: string | null;
	targetUserEmail: string | null;
	action: AdminAuditAction;
	details: Record<string, unknown> | null;
	ipAddress: string | null;
	userAgent: string | null;
	createdAt: string;
}

export interface AdminUsersAuditResponse {
	activeImpersonations: ImpersonationSessionAuditDto[];
	auditLogs: AdminSecurityAuditLogDto[];
}
