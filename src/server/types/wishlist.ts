import type { Database } from "@/db";
import type { WishlistToggleInput } from "@/shared/schemas/wishlist";
import type {
	WishlistListResponse,
	WishlistToggleResponse,
} from "@/shared/types/wishlist";

export interface WishlistServiceDeps {
	db?: Database;
}

export interface WishlistService {
	listUserWishlist(userId: string): Promise<WishlistListResponse>;
	toggleWishlistItem(
		userId: string,
		input: WishlistToggleInput,
	): Promise<WishlistToggleResponse>;
}
