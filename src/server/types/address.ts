import type { Database } from "@/db";
import type {
	DeleteAddressResponse,
	ParsedCreateAddressInput,
	UserAddressDto,
	UserAddressListResponse,
} from "@/shared/schemas/address";

export interface AddressServiceDeps {
	db?: Database;
	now?: () => Date;
}

export interface AddressService {
	listAddresses(userId: string): Promise<UserAddressListResponse>;
	createAddress(
		userId: string,
		input: ParsedCreateAddressInput,
	): Promise<UserAddressDto>;
	setDefaultAddress(userId: string, addressId: string): Promise<UserAddressDto>;
	deleteAddress(
		userId: string,
		addressId: string,
	): Promise<DeleteAddressResponse>;
}
