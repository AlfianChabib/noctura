import type { Database } from "@/db";
import type { Role } from "@/lib/auth-access";

export type DatabaseTransaction = Parameters<
	Parameters<Database["transaction"]>[0]
>[0];

export interface ServiceActor {
	id: string;
	role: Role;
}

export interface ExecutionContextLike {
	waitUntil: (promise: Promise<unknown>) => void;
}
