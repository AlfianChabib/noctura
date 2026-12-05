import { Hono, type MiddlewareHandler } from "hono";
import { wishlistToggleInputSchema } from "@/shared/schemas/wishlist";
import { type AuthEnv, requireAuth } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { wishlistService } from "../services/wishlist.service";
import type { WishlistService } from "../types/wishlist";

export interface WishlistRouteOptions {
	service?: WishlistService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createWishlistRoute({
	service = wishlistService,
	authMiddleware = requireAuth,
}: WishlistRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.get("/", authMiddleware, async (c) => {
			const user = c.get("user");
			const result = await service.listUserWishlist(user.id);
			return c.json(result, 200);
		})
		.post(
			"/toggle",
			authMiddleware,
			zodValidator("json", wishlistToggleInputSchema),
			async (c) => {
				const user = c.get("user");
				const payload = c.req.valid("json");
				const result = await service.toggleWishlistItem(user.id, payload);
				return c.json(result, 200);
			},
		);
}

export const wishlistRoute = createWishlistRoute();
