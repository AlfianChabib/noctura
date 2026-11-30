import { and, desc, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { db } from "@/db";
import { userAddresses } from "@/db/schema/auth";
import type {
	AddressService,
	AddressServiceDeps,
} from "@/server/types/address";
import type {
	DeleteAddressResponse,
	ParsedCreateAddressInput,
	UserAddressDto,
	UserAddressListResponse,
} from "@/shared/schemas/address";

function mapAddressRow(row: typeof userAddresses.$inferSelect): UserAddressDto {
	return {
		id: row.id,
		userId: row.userId,
		label: row.label,
		recipientName: row.recipientName,
		recipientPhone: row.recipientPhone,
		addressLine: row.addressLine,
		rajaongkirSubdistrictId: row.rajaongkirSubdistrictId,
		rajaongkirDistrictId: row.rajaongkirDistrictId ?? null,
		provinceName: row.provinceName,
		cityName: row.cityName,
		districtName: row.districtName,
		subdistrictName: row.subdistrictName,
		postalCode: row.postalCode,
		pinPointLat: row.pinPointLat !== null ? Number(row.pinPointLat) : null,
		pinPointLng: row.pinPointLng !== null ? Number(row.pinPointLng) : null,
		isDefault: row.isDefault,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	};
}

export function createAddressService(
	deps: AddressServiceDeps = {},
): AddressService {
	const database = deps.db ?? db;
	const now = deps.now ?? (() => new Date());

	return {
		async listAddresses(userId: string): Promise<UserAddressListResponse> {
			const rows = await database
				.select()
				.from(userAddresses)
				.where(eq(userAddresses.userId, userId))
				.orderBy(desc(userAddresses.isDefault), desc(userAddresses.updatedAt));

			return {
				items: rows.map(mapAddressRow),
			};
		},

		async createAddress(
			userId: string,
			input: ParsedCreateAddressInput,
		): Promise<UserAddressDto> {
			const referenceTime = now();

			const created = await database.transaction(async (tx) => {
				const existing = await tx
					.select({ id: userAddresses.id })
					.from(userAddresses)
					.where(eq(userAddresses.userId, userId))
					.limit(1);

				const shouldBeDefault = input.isDefault || existing.length === 0;

				if (shouldBeDefault) {
					await tx
						.update(userAddresses)
						.set({ isDefault: false, updatedAt: referenceTime })
						.where(
							and(
								eq(userAddresses.userId, userId),
								eq(userAddresses.isDefault, true),
							),
						);
				}

				const [inserted] = await tx
					.insert(userAddresses)
					.values({
						userId,
						label: input.label,
						recipientName: input.recipientName,
						recipientPhone: input.recipientPhone,
						addressLine: input.addressLine,
						rajaongkirSubdistrictId: input.rajaongkirSubdistrictId,
						rajaongkirDistrictId: input.rajaongkirDistrictId ?? null,
						provinceName: input.provinceName,
						cityName: input.cityName,
						districtName: input.districtName,
						subdistrictName: input.subdistrictName,
						postalCode: input.postalCode,
						pinPointLat:
							input.pinPointLat !== null && input.pinPointLat !== undefined
								? String(input.pinPointLat)
								: null,
						pinPointLng:
							input.pinPointLng !== null && input.pinPointLng !== undefined
								? String(input.pinPointLng)
								: null,
						isDefault: shouldBeDefault,
						createdAt: referenceTime,
						updatedAt: referenceTime,
					})
					.returning();

				return inserted;
			});

			return mapAddressRow(created);
		},

		async setDefaultAddress(
			userId: string,
			addressId: string,
		): Promise<UserAddressDto> {
			const referenceTime = now();

			const updated = await database.transaction(async (tx) => {
				const [target] = await tx
					.select()
					.from(userAddresses)
					.where(
						and(
							eq(userAddresses.id, addressId),
							eq(userAddresses.userId, userId),
						),
					)
					.limit(1);

				if (!target) {
					throw new HTTPException(404, {
						message: "Alamat pengiriman tidak ditemukan.",
					});
				}

				await tx
					.update(userAddresses)
					.set({ isDefault: false, updatedAt: referenceTime })
					.where(
						and(
							eq(userAddresses.userId, userId),
							eq(userAddresses.isDefault, true),
						),
					);

				const [nextDefault] = await tx
					.update(userAddresses)
					.set({ isDefault: true, updatedAt: referenceTime })
					.where(
						and(
							eq(userAddresses.id, addressId),
							eq(userAddresses.userId, userId),
						),
					)
					.returning();

				return nextDefault;
			});

			return mapAddressRow(updated);
		},

		async deleteAddress(
			userId: string,
			addressId: string,
		): Promise<DeleteAddressResponse> {
			const referenceTime = now();

			return database.transaction(async (tx) => {
				const [deleted] = await tx
					.delete(userAddresses)
					.where(
						and(
							eq(userAddresses.id, addressId),
							eq(userAddresses.userId, userId),
						),
					)
					.returning();

				if (!deleted) {
					throw new HTTPException(404, {
						message: "Alamat pengiriman tidak ditemukan.",
					});
				}

				let newDefaultId: string | null = null;
				if (deleted.isDefault) {
					const [replacement] = await tx
						.select({ id: userAddresses.id })
						.from(userAddresses)
						.where(eq(userAddresses.userId, userId))
						.orderBy(desc(userAddresses.updatedAt))
						.limit(1);

					if (replacement) {
						await tx
							.update(userAddresses)
							.set({ isDefault: true, updatedAt: referenceTime })
							.where(eq(userAddresses.id, replacement.id));
						newDefaultId = replacement.id;
					}
				}

				return {
					deletedId: deleted.id,
					newDefaultId,
				};
			});
		},
	};
}

export const addressService = createAddressService();
