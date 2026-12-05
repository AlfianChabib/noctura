import { z } from "zod";

export const MAX_GUEST_CART_ITEMS = 50;
export const MAX_CART_ITEM_QUANTITY = 99;

export const guestCartItemSchema = z.strictObject({
	variantId: z.uuid({ error: "Variant ID must be a valid UUID." }),
	quantity: z
		.number()
		.int({ error: "Quantity must be a whole integer." })
		.min(1, "Quantity must be at least 1.")
		.max(
			MAX_CART_ITEM_QUANTITY,
			`Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}.`,
		),
});

export type GuestCartItem = z.infer<typeof guestCartItemSchema>;

export const guestCartStateSchema = z.strictObject({
	items: z
		.array(guestCartItemSchema)
		.max(
			MAX_GUEST_CART_ITEMS,
			`Guest cart cannot exceed ${MAX_GUEST_CART_ITEMS} distinct variants.`,
		),
});

export type GuestCartState = z.infer<typeof guestCartStateSchema>;

export const guestCartStorageSchema = z.strictObject({
	state: guestCartStateSchema,
	version: z.number().int().nonnegative().optional(),
});

export type GuestCartStorageValue = z.infer<typeof guestCartStorageSchema>;

export const resolveCartVariantsQuerySchema = z.object({
	ids: z
		.union([z.string(), z.array(z.string())])
		.transform((val) => {
			const raw = Array.isArray(val) ? val : val.split(",");
			return Array.from(
				new Set(
					raw.map((item) => item.trim()).filter((item) => item.length > 0),
				),
			);
		})
		.pipe(
			z
				.array(z.uuid({ error: "Each variant ID must be a valid UUID." }))
				.max(
					MAX_GUEST_CART_ITEMS,
					`Cannot resolve more than ${MAX_GUEST_CART_ITEMS} variants at once.`,
				),
		),
});

export type ResolveCartVariantsQuery = z.infer<
	typeof resolveCartVariantsQuerySchema
>;

export const cartMergeItemSchema = z.object({
	variantId: z.uuid({ error: "Variant ID must be a valid UUID." }),
	quantity: z
		.number()
		.int({ error: "Quantity must be a whole integer." })
		.positive({ error: "Quantity must be a positive integer." }),
});

export type CartMergeItem = z.infer<typeof cartMergeItemSchema>;

export const cartMergeInputSchema = z.object({
	items: z.array(cartMergeItemSchema).max(MAX_GUEST_CART_ITEMS),
});

export type CartMergeInput = z.infer<typeof cartMergeInputSchema>;

export const addCartItemInputSchema = z.strictObject({
	variantId: z.uuid({ error: "Variant ID harus berupa UUID yang valid." }),
	quantity: z
		.number()
		.int({ error: "Quantity must be a whole integer." })
		.min(1, "Quantity must be at least 1.")
		.max(
			MAX_CART_ITEM_QUANTITY,
			`Quantity cannot exceed ${MAX_CART_ITEM_QUANTITY}.`,
		)
		.default(1),
});

export type AddCartItemInput = z.input<typeof addCartItemInputSchema>;

export const cartVariantParamSchema = z.object({
	variantId: z.uuid({ error: "Variant ID harus berupa UUID yang valid." }),
});

export type CartVariantParam = z.infer<typeof cartVariantParamSchema>;

export const updateItemQuantitySchema = z.object({
	quantity: z.number().int().nonnegative(),
});

export type UpdateItemQuantityInput = z.infer<typeof updateItemQuantitySchema>;

export interface CartMergeAdjustment {
	variantId: string;
	requestedQuantity: number;
	assignedQuantity: number;
	availableStock: number;
	message: string;
}

export interface UserCartItemDetail {
	id: string;
	variantId: string;
	quantity: number;
	productId: string;
	productName: string;
	productSlug: string;
	parentSku: string;
	sku: string;
	colorName: string;
	colorHex: string;
	sizeLabel: string;
	priceIdr: number;
	compareAtPriceIdr: number | null;
	stockQuantity: number;
	reservedQuantity: number;
	availableStock: number;
	imageUrl: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface UserCartResponse {
	cartId: string;
	userId: string;
	items: UserCartItemDetail[];
	totalItems: number;
	subtotalIdr: number;
}

export interface CartMergeResponse {
	cartId: string;
	mergedCount: number;
	adjustments: CartMergeAdjustment[];
	cart: UserCartResponse;
}
