import type { Database } from "@/db";
import type { ServiceActor } from "./common";

export type InventoryActor = ServiceActor;

export interface InventoryServiceDeps {
	db?: Database;
}
