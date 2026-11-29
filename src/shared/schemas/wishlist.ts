import { z } from "zod";

export const wishlistToggleInputSchema = z.object({
	productId: z.uuid({ error: "Invalid product ID." }),
	variantId: z.uuid({ error: "Invalid variant ID." }).nullish(),
});

export type WishlistToggleInput = z.infer<typeof wishlistToggleInputSchema>;
