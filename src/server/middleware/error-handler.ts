import type { ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { formatSafeErrorForLog } from "../lib/log-sanitizer";

export interface ApiErrorResponse {
	success: false;
	error: {
		message: string;
		status: number;
		code?: string;
		details?: Record<string, unknown>;
		stack?: string;
	};
}

export class ApiDomainError extends HTTPException {
	readonly code?: string;
	readonly details?: Record<string, unknown>;

	constructor(
		status: ContentfulStatusCode,
		options: {
			message: string;
			code?: string;
			details?: Record<string, unknown>;
			cause?: unknown;
		},
	) {
		super(status, { message: options.message, cause: options.cause });
		this.name = "ApiDomainError";
		this.code = options.code;
		this.details = options.details;
	}
}

export const errorHandler: ErrorHandler = (err, c) => {
	if (err instanceof ApiDomainError) {
		if (err.status >= 500) {
			console.error(
				`[API Error] ${c.req.method} ${c.req.path}:`,
				formatSafeErrorForLog(err),
			);
		}
		return c.json<ApiErrorResponse>(
			{
				success: false,
				error: {
					message: err.message,
					status: err.status,
					...(err.code ? { code: err.code } : {}),
					...(err.details ? { details: err.details } : {}),
				},
			},
			err.status,
		);
	}

	if (err instanceof HTTPException) {
		if (err.status >= 500) {
			console.error(
				`[API Error] ${c.req.method} ${c.req.path}:`,
				formatSafeErrorForLog(err),
			);
		}
		return c.json<ApiErrorResponse>(
			{
				success: false,
				error: {
					message: err.message,
					status: err.status,
				},
			},
			err.status,
		);
	}

	console.error(
		`[API Error] ${c.req.method} ${c.req.path}:`,
		formatSafeErrorForLog(err),
	);
	const isDev = process.env.NODE_ENV === "development";
	return c.json<ApiErrorResponse>(
		{
			success: false,
			error: {
				// Avoid leaking internal DB/runtime details in non-development 500 responses.
				message: isDev
					? err.message || "Internal Server Error"
					: "Internal Server Error",
				status: 500,
				...(isDev && err.stack ? { stack: err.stack } : {}),
			},
		},
		500,
	);
};

export const notFoundHandler: NotFoundHandler = (c) => {
	return c.json<ApiErrorResponse>(
		{
			success: false,
			error: {
				message: `Route not found: ${c.req.method} ${c.req.path}`,
				status: 404,
			},
		},
		404,
	);
};
