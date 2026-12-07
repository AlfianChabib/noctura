import {
	Check,
	Loader2,
	MapPin,
	Plus,
	Search,
	Star,
	Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { FormFieldShell, withForm } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useDestinationSearch } from "@/hooks/use-destination-search";
import { checkoutFormOpts } from "@/lib/forms/checkout";
import { formatFieldErrors } from "@/lib/forms/validation";
import {
	useDeleteAddressMutation,
	useSetDefaultAddressMutation,
} from "@/lib/queries/addresses";
import { cn } from "@/lib/utils";
import type { UserAddressDto } from "@/shared/schemas/address";
import type { ShippingDestination } from "@/shared/schemas/shipping";

export const AddressSelector = withForm({
	...checkoutFormOpts,
	props: {
		addresses: [] as readonly UserAddressDto[],
		isLoadingAddresses: false,
		onDestinationChange: (_subdistrictId: number) => {},
	},
	render: function AddressSelectorRender({
		form,
		addresses,
		isLoadingAddresses,
		onDestinationChange,
	}) {
		const setDefaultMutation = useSetDefaultAddressMutation();
		const deleteMutation = useDeleteAddressMutation();
		const destinationSearch = useDestinationSearch({ debounceMs: 400 });
		const [isSearchOpen, setIsSearchOpen] = useState(false);

		const handleSelectDestination = (dest: ShippingDestination) => {
			form.setFieldValue("newAddress.rajaongkirSubdistrictId", dest.id);
			form.setFieldValue("newAddress.provinceName", dest.province_name);
			form.setFieldValue("newAddress.cityName", dest.city_name);
			form.setFieldValue("newAddress.districtName", dest.district_name);
			form.setFieldValue("newAddress.subdistrictName", dest.subdistrict_name);
			form.setFieldValue("newAddress.postalCode", dest.zip_code);
			destinationSearch.setQuery("");
			setIsSearchOpen(false);
			onDestinationChange(dest.id);
		};

		const handleClearDestination = () => {
			form.setFieldValue("newAddress.rajaongkirSubdistrictId", 0);
			form.setFieldValue("newAddress.provinceName", "");
			form.setFieldValue("newAddress.cityName", "");
			form.setFieldValue("newAddress.districtName", "");
			form.setFieldValue("newAddress.subdistrictName", "");
			form.setFieldValue("newAddress.postalCode", "");
			onDestinationChange(0);
		};

		// Keep destinationSubdistrictId synced when switching modes or deleting addresses
		useEffect(() => {
			if (addresses.length === 0) {
				if (form.state.values.addressMode !== "new") {
					form.setFieldValue("addressMode", "new");
				}
				return;
			}

			if (form.state.values.addressMode === "saved") {
				const matched = addresses.find(
					(addr) => addr.id === form.state.values.addressId,
				);
				if (!matched) {
					const fallback =
						addresses.find((addr) => addr.isDefault) ?? addresses[0];
					if (fallback) {
						form.setFieldValue("addressId", fallback.id);
						onDestinationChange(fallback.rajaongkirSubdistrictId);
					}
				} else {
					onDestinationChange(matched.rajaongkirSubdistrictId);
				}
			}
		}, [addresses, form, onDestinationChange]);

		return (
			<section
				aria-labelledby="checkout-address-heading"
				className="border border-border bg-card p-5 sm:p-6 space-y-5"
			>
				<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-border pb-4">
					<div className="space-y-1">
						<h2
							id="checkout-address-heading"
							className="font-display text-base font-medium tracking-tight text-foreground"
						>
							Alamat Pengiriman
						</h2>
						<p className="text-xs text-muted-foreground">
							Pilih alamat tersimpan atau cari kelurahan/kode pos baru via
							RajaOngkir.
						</p>
					</div>

					<form.Subscribe selector={(s) => s.values.addressMode}>
						{(addressMode) =>
							addresses.length > 0 ? (
								<Button
									type="button"
									variant="outline"
									size="sm"
									onClick={() => {
										if (addressMode === "saved") {
											form.setFieldValue("addressMode", "new");
											onDestinationChange(
												form.state.values.newAddress.rajaongkirSubdistrictId,
											);
										} else {
											form.setFieldValue("addressMode", "saved");
											const matched =
												addresses.find(
													(a) => a.id === form.state.values.addressId,
												) ??
												addresses.find((a) => a.isDefault) ??
												addresses[0];
											if (matched) {
												form.setFieldValue("addressId", matched.id);
												onDestinationChange(matched.rajaongkirSubdistrictId);
											}
										}
									}}
									className="rounded-none text-xs uppercase tracking-wider shrink-0"
								>
									{addressMode === "saved" ? (
										<>
											<Plus className="h-3.5 w-3.5 stroke-[1.5]" />
											<span>Alamat Baru</span>
										</>
									) : (
										<span>Pilih Alamat Tersimpan ({addresses.length})</span>
									)}
								</Button>
							) : null
						}
					</form.Subscribe>
				</div>

				{isLoadingAddresses ? (
					<div className="space-y-3" aria-busy="true">
						<div className="h-24 w-full animate-pulse border border-border bg-muted/40" />
						<div className="h-24 w-full animate-pulse border border-border bg-muted/40" />
					</div>
				) : (
					<form.Subscribe selector={(s) => s.values.addressMode}>
						{(addressMode) =>
							addressMode === "saved" && addresses.length > 0 ? (
								<form.Field name="addressId">
									{(field) => {
										const error = formatFieldErrors(field.state.meta.errors);
										return (
											<FormFieldShell
												label="Daftar Alamat Tersimpan"
												error={error}
												labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
											>
												<RadioGroup
													value={field.state.value}
													onValueChange={(nextId) => {
														field.handleChange(nextId);
														const selected = addresses.find(
															(addr) => addr.id === nextId,
														);
														if (selected) {
															onDestinationChange(
																selected.rajaongkirSubdistrictId,
															);
														}
													}}
													className="grid gap-3"
												>
													{addresses.map((address) => {
														const isSelected = field.state.value === address.id;
														return (
															<div
																key={address.id}
																className={cn(
																	"border p-4 transition-colors",
																	isSelected
																		? "border-foreground bg-secondary/40"
																		: "border-border bg-background hover:border-foreground/40",
																)}
															>
																<div className="flex items-start gap-3">
																	<RadioGroupItem
																		id={`saved-address-${address.id}`}
																		value={address.id}
																		className="mt-0.5"
																	/>
																	<label
																		htmlFor={`saved-address-${address.id}`}
																		className="flex-1 cursor-pointer space-y-1.5"
																	>
																		<div className="flex flex-wrap items-center gap-2">
																			<span className="text-xs font-medium uppercase tracking-wider text-foreground">
																				{address.label}
																			</span>
																			{address.isDefault && (
																				<Badge
																					variant="editorial"
																					size="sm"
																					className="text-[10px]"
																				>
																					Utama
																				</Badge>
																			)}
																			<span className="text-xs text-muted-foreground">
																				· {address.recipientName} (
																				{address.recipientPhone})
																			</span>
																		</div>
																		<p className="text-xs leading-relaxed text-foreground">
																			{address.addressLine}
																		</p>
																		<p className="text-[11px] text-muted-foreground">
																			{address.subdistrictName},{" "}
																			{address.districtName}, {address.cityName}
																			, {address.provinceName}{" "}
																			<span className="font-mono">
																				{address.postalCode}
																			</span>
																		</p>
																	</label>

																	<div className="flex items-center gap-1 shrink-0">
																		{!address.isDefault && (
																			<Button
																				type="button"
																				variant="ghost"
																				size="sm"
																				disabled={setDefaultMutation.isPending}
																				onClick={() =>
																					setDefaultMutation.mutate(address.id)
																				}
																				title="Jadikan alamat utama"
																				className="h-7 px-2 text-[11px] text-muted-foreground hover:text-foreground"
																			>
																				<Star className="h-3 w-3 stroke-[1.5]" />
																				<span className="sr-only sm:not-sr-only">
																					Utama
																				</span>
																			</Button>
																		)}
																		<Button
																			type="button"
																			variant="ghost"
																			size="sm"
																			disabled={deleteMutation.isPending}
																			onClick={() =>
																				deleteMutation.mutate(address.id)
																			}
																			aria-label={`Hapus alamat ${address.label}`}
																			className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
																		>
																			<Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
																		</Button>
																	</div>
																</div>
															</div>
														);
													})}
												</RadioGroup>
											</FormFieldShell>
										);
									}}
								</form.Field>
							) : (
								<div className="space-y-4">
									<div className="grid gap-4 sm:grid-cols-2">
										<form.AppField name="newAddress.recipientName">
											{(field) => (
												<field.InputField
													id="checkout-recipient-name"
													label="Nama Penerima *"
													autoComplete="name"
													placeholder="Nama lengkap penerima paket"
													labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
												/>
											)}
										</form.AppField>

										<form.AppField name="newAddress.recipientPhone">
											{(field) => (
												<field.InputField
													id="checkout-recipient-phone"
													label="Nomor Telepon / WhatsApp *"
													type="tel"
													autoComplete="tel"
													placeholder="081234567890"
													description="5 digit terakhir dipakai untuk verifikasi resi kurir."
													labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
												/>
											)}
										</form.AppField>
									</div>

									{/* RajaOngkir Direct Search Wilayah */}
									<form.Subscribe
										selector={(s) => ({
											subdistrictId:
												s.values.newAddress.rajaongkirSubdistrictId,
											provinceName: s.values.newAddress.provinceName,
											cityName: s.values.newAddress.cityName,
											districtName: s.values.newAddress.districtName,
											subdistrictName: s.values.newAddress.subdistrictName,
											postalCode: s.values.newAddress.postalCode,
										})}
									>
										{(selectedRegion) => (
											<form.Field name="newAddress.rajaongkirSubdistrictId">
												{(subdistrictField) => {
													const regionError = formatFieldErrors(
														subdistrictField.state.meta.errors,
													);

													return (
														<FormFieldShell
															label="Kelurahan / Kecamatan / Kode Pos *"
															htmlFor="checkout-destination-search"
															description="Ketik minimal 2 huruf nama kelurahan, kecamatan, kota, atau kode pos."
															error={regionError}
															labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
														>
															{selectedRegion.subdistrictId > 0 &&
															!isSearchOpen ? (
																<div className="flex items-center justify-between gap-3 border border-foreground bg-secondary/40 px-3.5 py-2.5 text-xs">
																	<div className="flex items-start gap-2.5 min-w-0">
																		<MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 stroke-[1.5] text-foreground" />
																		<div className="min-w-0">
																			<p className="font-medium text-foreground truncate">
																				{selectedRegion.subdistrictName},{" "}
																				{selectedRegion.districtName}
																			</p>
																			<p className="text-[11px] text-muted-foreground">
																				{selectedRegion.cityName},{" "}
																				{selectedRegion.provinceName} ·{" "}
																				<span className="font-mono">
																					{selectedRegion.postalCode}
																				</span>
																			</p>
																		</div>
																	</div>
																	<Button
																		type="button"
																		variant="outline"
																		size="sm"
																		onClick={() => {
																			handleClearDestination();
																			setIsSearchOpen(true);
																		}}
																		className="h-7 px-2.5 text-[11px] uppercase tracking-wider shrink-0"
																	>
																		Ubah
																	</Button>
																</div>
															) : (
																<div className="relative">
																	<div className="relative">
																		<Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
																		<Input
																			id="checkout-destination-search"
																			type="text"
																			value={destinationSearch.query}
																			onFocus={() => setIsSearchOpen(true)}
																			onChange={(e) => {
																				destinationSearch.setQuery(
																					e.target.value,
																				);
																				setIsSearchOpen(true);
																			}}
																			placeholder="Contoh: Menteng, Kebayoran Baru, atau 10310"
																			aria-invalid={Boolean(regionError)}
																			className={cn(
																				"pl-9 pr-9 text-sm",
																				regionError && "border-destructive",
																			)}
																		/>
																		{destinationSearch.isFetching && (
																			<Loader2 className="absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
																		)}
																	</div>

																	{isSearchOpen &&
																		destinationSearch.isQueryReady && (
																			<div className="mt-1 max-h-60 overflow-y-auto border border-border bg-popover text-popover-foreground shadow-sm">
																				{destinationSearch.isLoading ? (
																					<div className="px-3.5 py-3 text-xs text-muted-foreground">
																						Mencari wilayah RajaOngkir...
																					</div>
																				) : destinationSearch.isError ? (
																					<div className="px-3.5 py-3 text-xs text-destructive">
																						{destinationSearch.error instanceof
																						Error
																							? destinationSearch.error.message
																							: "Gagal memuat wilayah tujuan."}
																					</div>
																				) : destinationSearch.destinations
																						.length === 0 ? (
																					<div className="px-3.5 py-3 text-xs text-muted-foreground">
																						Wilayah tidak ditemukan. Coba kata
																						kunci kecamatan atau kode pos.
																					</div>
																				) : (
																					<ul className="divide-y divide-border">
																						{destinationSearch.destinations.map(
																							(dest) => (
																								<li key={dest.id}>
																									<button
																										type="button"
																										onClick={() =>
																											handleSelectDestination(
																												dest,
																											)
																										}
																										className="flex w-full items-start justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition-colors hover:bg-secondary"
																									>
																										<div>
																											<p className="font-medium text-foreground">
																												{dest.subdistrict_name},{" "}
																												{dest.district_name}
																											</p>
																											<p className="text-[11px] text-muted-foreground">
																												{dest.city_name},{" "}
																												{dest.province_name}
																											</p>
																										</div>
																										<span className="font-mono text-[11px] text-muted-foreground shrink-0">
																											{dest.zip_code}
																										</span>
																									</button>
																								</li>
																							),
																						)}
																					</ul>
																				)}
																			</div>
																		)}
																</div>
															)}
														</FormFieldShell>
													);
												}}
											</form.Field>
										)}
									</form.Subscribe>

									<form.AppField name="newAddress.addressLine">
										{(field) => (
											<field.TextareaField
												id="checkout-address-line"
												label="Alamat Lengkap *"
												rows={3}
												placeholder="Nama jalan, nomor rumah/gedung, RT/RW, dan patokan pengiriman"
												labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
											/>
										)}
									</form.AppField>

									<div className="grid gap-4 sm:grid-cols-2">
										<form.AppField name="newAddress.postalCode">
											{(field) => (
												<field.InputField
													id="checkout-postal-code"
													label="Kode Pos *"
													placeholder="10310"
													inputClassName="font-mono text-xs"
													labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
												/>
											)}
										</form.AppField>

										<form.Subscribe
											selector={(s) => s.values.newAddress.saveToAddressBook}
										>
											{(saveToBook) =>
												saveToBook ? (
													<form.AppField name="newAddress.label">
														{(field) => (
															<field.InputField
																id="checkout-address-label"
																label="Label Alamat *"
																placeholder="Rumah / Kantor / Studio"
																labelClassName="text-xs uppercase tracking-wider text-muted-foreground"
															/>
														)}
													</form.AppField>
												) : (
													<div />
												)
											}
										</form.Subscribe>
									</div>

									<form.Field name="newAddress.saveToAddressBook">
										{(saveField) => (
											<div className="flex items-center gap-2.5 pt-1">
												<Checkbox
													id="checkout-save-address"
													checked={saveField.state.value}
													onCheckedChange={(checked) =>
														saveField.handleChange(Boolean(checked))
													}
												/>
												<Label
													htmlFor="checkout-save-address"
													className="text-xs text-muted-foreground cursor-pointer font-normal"
												>
													Simpan alamat ini ke buku alamat untuk checkout
													berikutnya
												</Label>
											</div>
										)}
									</form.Field>
								</div>
							)
						}
					</form.Subscribe>
				)}

				{/* Verified region badge summary */}
				<form.Subscribe
					selector={(s) => ({
						mode: s.values.addressMode,
						addressId: s.values.addressId,
						subId: s.values.newAddress.rajaongkirSubdistrictId,
					})}
				>
					{({ mode, addressId, subId }) => {
						const activeSaved =
							mode === "saved"
								? addresses.find((a) => a.id === addressId)
								: undefined;
						const ready = Boolean(activeSaved) || (mode === "new" && subId > 0);
						if (!ready) return null;

						return (
							<div className="flex items-center gap-2 border-t border-border pt-3 text-[11px] text-muted-foreground">
								<Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
								<span>
									{activeSaved
										? `Tujuan aktif: ${activeSaved.subdistrictName}, ${activeSaved.cityName} (${activeSaved.postalCode})`
										: "Wilayah tujuan RajaOngkir terverifikasi untuk kalkulasi ongkos kirim."}
								</span>
							</div>
						);
					}}
				</form.Subscribe>
			</section>
		);
	},
});
