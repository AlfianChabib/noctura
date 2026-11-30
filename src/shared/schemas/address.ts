import { z } from "zod";
import { shippingAddressInputSchema } from "./checkout";

export const MAX_ADDRESS_LABEL_LENGTH = 50;

export const createAddressInputSchema = z.strictObject({
	label: z
		.string({ error: "Label alamat wajib diisi." })
		.trim()
		.min(1, "Label alamat wajib diisi.")
		.max(
			MAX_ADDRESS_LABEL_LENGTH,
			`Label alamat maksimal ${MAX_ADDRESS_LABEL_LENGTH} karakter.`,
		),
	...shippingAddressInputSchema.shape,
	isDefault: z.boolean().default(false),
});

export type CreateAddressInput = z.input<typeof createAddressInputSchema>;
export type ParsedCreateAddressInput = z.output<
	typeof createAddressInputSchema
>;

export const addressIdParamsSchema = z.object({
	id: z.uuid({ error: "Address ID harus berupa UUID yang valid." }),
});

export interface UserAddressDto {
	id: string;
	userId: string;
	label: string;
	recipientName: string;
	recipientPhone: string;
	addressLine: string;
	rajaongkirSubdistrictId: number;
	rajaongkirDistrictId: number | null;
	provinceName: string;
	cityName: string;
	districtName: string;
	subdistrictName: string;
	postalCode: string;
	pinPointLat: number | null;
	pinPointLng: number | null;
	isDefault: boolean;
	createdAt: string;
	updatedAt: string;
}

export interface UserAddressListResponse {
	items: UserAddressDto[];
}

export interface CreateAddressResponse {
	address: UserAddressDto;
}

export interface DeleteAddressResponse {
	deletedId: string;
	newDefaultId: string | null;
}
