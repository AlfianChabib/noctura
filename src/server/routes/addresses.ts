import { Hono, type MiddlewareHandler } from "hono";
import {
	addressIdParamsSchema,
	createAddressInputSchema,
} from "@/shared/schemas/address";
import { type AuthEnv, requireRole } from "../middleware/auth";
import { zodValidator } from "../middleware/validate";
import { addressService } from "../services/address.service";
import type { AddressService } from "../types/address";

export interface AddressesRouteOptions {
	service?: AddressService;
	authMiddleware?: MiddlewareHandler<AuthEnv>;
}

export function createAddressesRoute({
	service = addressService,
	authMiddleware = requireRole(["customer"]),
}: AddressesRouteOptions = {}) {
	return new Hono<AuthEnv>()
		.use("*", authMiddleware)
		.get("/", async (c) => {
			const user = c.get("user");
			const result = await service.listAddresses(user.id);
			return c.json(result, 200);
		})
		.post("/", zodValidator("json", createAddressInputSchema), async (c) => {
			const user = c.get("user");
			const payload = c.req.valid("json");
			const address = await service.createAddress(user.id, payload);
			return c.json({ address }, 201);
		})
		.patch(
			"/:id/default",
			zodValidator("param", addressIdParamsSchema),
			async (c) => {
				const user = c.get("user");
				const { id } = c.req.valid("param");
				const address = await service.setDefaultAddress(user.id, id);
				return c.json({ address }, 200);
			},
		)
		.delete("/:id", zodValidator("param", addressIdParamsSchema), async (c) => {
			const user = c.get("user");
			const { id } = c.req.valid("param");
			const result = await service.deleteAddress(user.id, id);
			return c.json(result, 200);
		});
}

export const addressesRoute = createAddressesRoute();
