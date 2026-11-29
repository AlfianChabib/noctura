import type { Database } from "@/db";
import type { ServiceActor } from "./common";

export type CatalogActor = ServiceActor;

export interface CatalogServiceDeps {
	db?: Database;
}
