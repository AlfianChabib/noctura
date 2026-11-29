export interface PgErrorDetails {
	code?: string;
	constraint?: string;
	message?: string;
	detail?: string;
}

/**
 * Walks an error and its `.cause` chain to extract PostgreSQL error metadata.
 */
export function getPgErrorDetails(err: unknown, maxDepth = 4): PgErrorDetails {
	let current: unknown = err;
	for (
		let depth = 0;
		depth < maxDepth && current && typeof current === "object";
		depth++
	) {
		const record = current as {
			code?: unknown;
			constraint?: unknown;
			message?: unknown;
			detail?: unknown;
			cause?: unknown;
		};
		if (typeof record.code === "string") {
			return {
				code: record.code,
				constraint:
					typeof record.constraint === "string" ? record.constraint : undefined,
				message:
					typeof record.message === "string" ? record.message : undefined,
				detail: typeof record.detail === "string" ? record.detail : undefined,
			};
		}
		current = record.cause;
	}
	return {};
}

/**
 * Checks whether an error (or any `.cause` in its chain) represents a PostgreSQL
 * unique constraint violation (`23505`) matching `constraintName`.
 */
export function isUniqueConstraintViolation(
	error: unknown,
	constraintName: string,
): boolean {
	let current: unknown = error;
	for (
		let depth = 0;
		depth < 4 && current && typeof current === "object";
		depth++
	) {
		const record = current as {
			code?: unknown;
			constraint?: unknown;
			message?: unknown;
			detail?: unknown;
			cause?: unknown;
		};
		if (record.code === "23505") {
			if (record.constraint === constraintName) {
				return true;
			}
			const combinedText = `${String(record.message ?? "")} ${String(record.detail ?? "")}`;
			if (combinedText.includes(constraintName)) {
				return true;
			}
		}
		current = record.cause;
	}
	return false;
}
