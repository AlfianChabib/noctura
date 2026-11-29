import type { Database } from "@/db";
import type {
	DestinationSearchQuery,
	DestinationSearchResponse,
	ShippingDestination,
	ShippingQuoteRequest,
	ShippingQuoteResponse,
} from "@/shared/schemas/shipping";

export interface RajaOngkirConfig {
	apiKey: string;
	baseUrl: string;
	originSubdistrictId: number;
}

export interface DestinationCache {
	get(
		key: string,
	): Promise<ShippingDestination[] | null> | ShippingDestination[] | null;
	set(
		key: string,
		items: ShippingDestination[],
		ttlMs: number,
	): Promise<void> | void;
}

export interface SyncDestinationCache {
	get(key: string): ShippingDestination[] | null;
	set(key: string, items: ShippingDestination[], ttlMs: number): void;
}

export interface ShippingServiceDeps {
	db?: Database;
	fetchFn?: typeof fetch;
	getConfig?: () => Partial<RajaOngkirConfig>;
	destinationCache?: DestinationCache;
	now?: () => Date;
}

export interface ShippingService {
	searchDestinations(
		query: DestinationSearchQuery,
	): Promise<DestinationSearchResponse>;
	getShippingQuote(input: ShippingQuoteRequest): Promise<ShippingQuoteResponse>;
}

export interface RawDestinationItem {
	id?: unknown;
	label?: unknown;
	province_name?: unknown;
	province?: unknown;
	city_name?: unknown;
	city?: unknown;
	district_name?: unknown;
	district?: unknown;
	subdistrict_name?: unknown;
	subdistrict?: unknown;
	zip_code?: unknown;
}

export interface RawDomesticCostItem {
	code?: unknown;
	name?: unknown;
	service?: unknown;
	service_code?: unknown;
	description?: unknown;
	cost?: unknown;
	price?: unknown;
	etd?: unknown;
}

export interface RajaOngkirEnvelope<T> {
	meta?: {
		code?: unknown;
		status?: unknown;
		message?: unknown;
	};
	data?: T;
}
