import type { Database } from "@/db";
import type {
	AdminUsersAuditResponse,
	AdminUsersListQuery,
	AdminUsersListResponse,
} from "@/shared/schemas/admin-users";

export interface UserAdminService {
	listAdminUsers(query: AdminUsersListQuery): Promise<AdminUsersListResponse>;
	listSecurityAuditTrail(limit?: number): Promise<AdminUsersAuditResponse>;
}

export interface UserAdminServiceDeps {
	database?: Database;
	now?: () => Date;
}
