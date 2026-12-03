import { Hono, type MiddlewareHandler } from "hono";
import {
	destinationSearchQuerySchema,
	shippingQuoteRequestSchema,
} from "@/shared/schemas/shipping";
import type { AuthEnv } from "../middleware/auth";
import {
	createDestinationsRateLimitMiddleware,
	createShippingQuoteRateLimitMiddleware,
} from "../middleware/rate-limit";
import { zodValidator } from "../middleware/validate";
import { shippingService } from "../services/shipping.service";
import type { ShippingService } from "../types/shipping";

export interface ShippingRouteOptions {
	service?: ShippingService;
	destinationsRateLimitMiddleware?: MiddlewareHandler;
	quoteRateLimitMiddleware?: MiddlewareHandler;
}

export function createShippingRoute({
	service = shippingService,
	destinationsRateLimitMiddleware = createDestinationsRateLimitMiddleware(),
	quoteRateLimitMiddleware = createShippingQuoteRateLimitMiddleware(),
}: ShippingRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/destinations",
			destinationsRateLimitMiddleware,
			zodValidator("query", destinationSearchQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.searchDestinations(query);
				return c.json(result, 200);
			},
		)
		.post(
			"/quote",
			quoteRateLimitMiddleware,
			zodValidator("json", shippingQuoteRequestSchema),
			async (c) => {
				const payload = c.req.valid("json");
				const result = await service.getShippingQuote(payload);
				return c.json(result, 200);
			},
		);
}

export const shippingRoute = createShippingRoute();
