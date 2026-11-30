import type { Database } from "@/db";
import type {
	CartMergeInput,
	CartMergeResponse,
	UserCartResponse,
} from "@/shared/schemas/cart";

export interface CartServiceDeps {
	db?: Database;
}

export interface CartService {
	getOrCreateUserCart(userId: string): Promise<string>;
	getUserCart(userId: string): Promise<UserCartResponse>;
	addCartItem(
		userId: string,
		variantId: string,
		quantity: number,
	): Promise<UserCartResponse>;
	mergeGuestCart(
		userId: string,
		input: CartMergeInput,
	): Promise<CartMergeResponse>;
	updateCartItemQuantity(
		userId: string,
		variantId: string,
		quantity: number,
	): Promise<UserCartResponse>;
	removeCartItem(userId: string, variantId: string): Promise<UserCartResponse>;
	clearUserCart(userId: string): Promise<UserCartResponse>;
}
