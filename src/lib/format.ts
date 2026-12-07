const idrFormatter = new Intl.NumberFormat("id-ID", {
	style: "currency",
	currency: "IDR",
	maximumFractionDigits: 0,
});

export const ID_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
	timeStyle: "short",
});

export const ID_DATE_MEDIUM_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	dateStyle: "medium",
});

export const ID_MANIFEST_DATE_FORMATTER = new Intl.DateTimeFormat("id-ID", {
	day: "2-digit",
	month: "short",
	year: "numeric",
});

export function formatIdr(amount: number): string {
	return idrFormatter.format(amount);
}

function toValidDate(value: string | Date | null | undefined): Date | null {
	if (!value) return null;
	const parsed = value instanceof Date ? value : new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDateTimeOrNull(
	value: string | Date | null | undefined,
): string | null {
	const parsed = toValidDate(value);
	return parsed ? ID_DATE_TIME_FORMATTER.format(parsed) : null;
}

export function formatDateTimeId(
	value: string | Date | null | undefined,
	fallback = "—",
): string {
	return formatDateTimeOrNull(value) ?? fallback;
}

export function formatDateMediumId(
	value: string | Date | null | undefined,
	fallback = "—",
): string {
	const parsed = toValidDate(value);
	return parsed ? ID_DATE_MEDIUM_FORMATTER.format(parsed) : fallback;
}

export function formatDateShortId(
	value: string | Date | null | undefined,
	fallback = "—",
): string {
	const parsed = toValidDate(value);
	return parsed ? ID_MANIFEST_DATE_FORMATTER.format(parsed) : fallback;
}

export function formatWeightKg(grams: number): string {
	const kg = grams / 1000;
	return `${grams.toLocaleString("id-ID")} g (${kg.toFixed(kg >= 1 ? 1 : 2)} kg)`;
}

export function parsePositiveIntInput(raw: string): number | undefined {
	if (!raw.trim()) return undefined;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseNonNegativeIntInput(raw: string): number | undefined {
	if (!raw.trim()) return undefined;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}
