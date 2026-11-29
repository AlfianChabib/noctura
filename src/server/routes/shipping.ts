import { Hono } from "hono";
import {
	destinationSearchQuerySchema,
	shippingQuoteRequestSchema,
} from "@/shared/schemas/shipping";
import type { AuthEnv } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { shippingService } from "../services/shipping.service";
import type { ShippingService } from "../types/shipping";

export interface ShippingRouteOptions {
	service?: ShippingService;
}

export function createShippingRoute({
	service = shippingService,
}: ShippingRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get(
			"/destinations",
			zodValidator("query", destinationSearchQuerySchema),
			async (c) => {
				const query = c.req.valid("query");
				const result = await service.searchDestinations(query);
				return c.json(result, 200);
			},
		)
		.post(
			"/quote",
			zodValidator("json", shippingQuoteRequestSchema),
			async (c) => {
				const payload = c.req.valid("json");
				const result = await service.getShippingQuote(payload);
				return c.json(result, 200);
			},
		);
}

export const shippingRoute = createShippingRoute();
