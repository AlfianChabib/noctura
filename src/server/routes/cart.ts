import { Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";
import {
	addCartItemInputSchema,
	cartMergeInputSchema,
} from "@/shared/schemas/cart";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { cartService } from "../services/cart.service";
import type { CartService } from "../types/cart";

export interface CartRouteOptions {
	service?: CartService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
}

const updateItemQuantitySchema = z.object({
	quantity: z.number().int().nonnegative(),
});

export function createCartRoute({
	service = cartService,
	authMiddleware = requireRole(["customer"]),
}: CartRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.use("*", authMiddleware)
		.get("/", async (c) => {
			const user = c.get("user");
			const result = await service.getUserCart(user.id);
			return c.json(result, 200);
		})
		.post("/items", zodValidator("json", addCartItemInputSchema), async (c) => {
			const user = c.get("user");
			const { variantId, quantity } = c.req.valid("json");
			const result = await service.addCartItem(user.id, variantId, quantity);
			return c.json(result, 200);
		})
		.post("/merge", zodValidator("json", cartMergeInputSchema), async (c) => {
			const user = c.get("user");
			const payload = c.req.valid("json");
			const result = await service.mergeGuestCart(user.id, payload);
			return c.json(result, 200);
		})
		.patch(
			"/items/:variantId",
			zodValidator("json", updateItemQuantitySchema),
			async (c) => {
				const user = c.get("user");
				const variantId = c.req.param("variantId");
				const { quantity } = c.req.valid("json");
				const result = await service.updateCartItemQuantity(
					user.id,
					variantId,
					quantity,
				);
				return c.json(result, 200);
			},
		)
		.delete("/items/:variantId", async (c) => {
			const user = c.get("user");
			const variantId = c.req.param("variantId");
			const result = await service.removeCartItem(user.id, variantId);
			return c.json(result, 200);
		})
		.delete("/", async (c) => {
			const user = c.get("user");
			const result = await service.clearUserCart(user.id);
			return c.json(result, 200);
		});
}

export const cartRoute = createCartRoute();
