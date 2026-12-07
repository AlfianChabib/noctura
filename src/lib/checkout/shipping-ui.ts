import { SUPPORTED_COURIERS } from "@/shared/schemas/shipping";

export interface CourierBrandVisual {
	shortCode: string;
	displayName: string;
	accentClass: string;
}

export const COURIER_BRAND_META: Record<string, CourierBrandVisual> = {
	jne: {
		shortCode: "JNE",
		displayName: "JNE Express",
		accentClass:
			"border-blue-600/35 bg-blue-600/10 text-blue-700 dark:text-blue-300",
	},
	jnt: {
		shortCode: "J&T",
		displayName: "J&T Express",
		accentClass:
			"border-red-600/35 bg-red-600/10 text-red-700 dark:text-red-300",
	},
	sicepat: {
		shortCode: "SiCepat",
		displayName: "SiCepat Ekspres",
		accentClass:
			"border-rose-600/35 bg-rose-600/10 text-rose-700 dark:text-rose-300",
	},
	lion: {
		shortCode: "LION",
		displayName: "Lion Parcel",
		accentClass:
			"border-amber-600/35 bg-amber-600/10 text-amber-800 dark:text-amber-300",
	},
	pos: {
		shortCode: "POS",
		displayName: "POS Indonesia",
		accentClass:
			"border-orange-600/35 bg-orange-600/10 text-orange-800 dark:text-orange-300",
	},
};

export function getCourierVisual(
	courierCode: string,
	fallbackName: string,
): CourierBrandVisual {
	const key = courierCode.trim().toLowerCase();
	return (
		COURIER_BRAND_META[key] ?? {
			shortCode: courierCode.toUpperCase(),
			displayName: fallbackName || courierCode.toUpperCase(),
			accentClass: "border-border bg-secondary text-foreground",
		}
	);
}

export function rateIdentity(
	courierCode: string,
	courierService: string,
): string {
	return `${courierCode.trim().toLowerCase()}::${courierService.trim().toUpperCase()}`;
}

export const COURIER_SELECT_OPTIONS = SUPPORTED_COURIERS.map((code) => ({
	value: code,
	label: code.toUpperCase(),
}));
