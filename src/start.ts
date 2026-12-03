import {
	createCsrfMiddleware,
	createMiddleware,
	createStart,
} from "@tanstack/react-start";
import { applySecurityHeadersToResponse } from "./server/middleware/security-headers";

const csrfMiddleware = createCsrfMiddleware({
	filter: (ctx) => ctx.handlerType === "serverFn",
});

const securityHeadersRequestMiddleware = createMiddleware({
	type: "request",
}).server(async ({ next }) => {
	const result = await next();
	return {
		...result,
		response: applySecurityHeadersToResponse(result.response),
	};
});

export const startInstance = createStart(() => ({
	requestMiddleware: [csrfMiddleware, securityHeadersRequestMiddleware],
}));
