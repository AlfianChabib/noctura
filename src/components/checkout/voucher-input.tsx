import { Check, Loader2, Tag, X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { useAppForm } from "@/components/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatIdr } from "@/lib/format";
import {
	type ValidateVoucherApiOptions,
	validateVoucherApi,
} from "@/lib/queries/vouchers";
import { cn } from "@/lib/utils";
import {
	MAX_VOUCHER_CODE_LENGTH,
	type VoucherValidateInput,
	type VoucherValidateResponse,
} from "@/shared/schemas/voucher";

export const DEFAULT_VOUCHER_DEBOUNCE_MS = 500;

export type VoucherValidateFn = (
	input: VoucherValidateInput,
	options?: ValidateVoucherApiOptions,
) => Promise<VoucherValidateResponse>;

export interface CreateVoucherAsyncValidatorOptions {
	getSubtotalIdr: () => number;
	getShippingCostIdr: () => number;
	validateFn?: VoucherValidateFn;
	onApply?: (voucher: VoucherValidateResponse) => void;
	onClear?: () => void;
}

/**
 * Builds the debounced TanStack Form `onChangeAsync` validator for voucher codes.
 */
export function createVoucherAsyncValidator({
	getSubtotalIdr,
	getShippingCostIdr,
	validateFn = validateVoucherApi,
	onApply,
	onClear,
}: CreateVoucherAsyncValidatorOptions) {
	return async ({
		value,
		signal,
	}: {
		value: string;
		signal?: AbortSignal;
	}): Promise<string | undefined> => {
		const normalizedCode = value.trim().toUpperCase();
		if (!normalizedCode) {
			onClear?.();
			return undefined;
		}

		if (normalizedCode.length > MAX_VOUCHER_CODE_LENGTH) {
			onClear?.();
			return `Kode voucher maksimal ${MAX_VOUCHER_CODE_LENGTH} karakter.`;
		}

		try {
			const result = await validateFn(
				{
					code: normalizedCode,
					subtotalIdr: getSubtotalIdr(),
					shippingCostIdr: getShippingCostIdr(),
				},
				{ signal },
			);
			onApply?.(result);
			return undefined;
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") {
				return undefined;
			}
			onClear?.();
			return error instanceof Error
				? error.message
				: "Kode voucher tidak valid.";
		}
	};
}

export interface VoucherInputProps {
	subtotalIdr: number;
	shippingCostIdr: number;
	appliedVoucher: VoucherValidateResponse | null;
	onApplyVoucher: (voucher: VoucherValidateResponse) => void;
	onClearVoucher: () => void;
	disabled?: boolean;
	debounceMs?: number;
	className?: string;
}

export function VoucherInput({
	subtotalIdr,
	shippingCostIdr,
	appliedVoucher,
	onApplyVoucher,
	onClearVoucher,
	disabled = false,
	debounceMs = DEFAULT_VOUCHER_DEBOUNCE_MS,
	className,
}: VoucherInputProps) {
	const subtotalRef = useRef(subtotalIdr);
	const shippingRef = useRef(shippingCostIdr);
	const onApplyRef = useRef(onApplyVoucher);
	const onClearRef = useRef(onClearVoucher);

	subtotalRef.current = subtotalIdr;
	shippingRef.current = shippingCostIdr;
	onApplyRef.current = onApplyVoucher;
	onClearRef.current = onClearVoucher;

	const form = useAppForm({
		defaultValues: {
			code: appliedVoucher?.code ?? "",
		},
	});

	// Re-validate applied voucher whenever subtotal or shipping quote changes
	useEffect(() => {
		if (!appliedVoucher) {
			return;
		}
		if (
			appliedVoucher.subtotalIdr === subtotalIdr &&
			appliedVoucher.shippingCostIdr === shippingCostIdr
		) {
			return;
		}

		void form.validateField("code", "change");
	}, [appliedVoucher, form, shippingCostIdr, subtotalIdr]);

	const handleClear = () => {
		form.setFieldValue("code", "");
		onClearVoucher();
	};

	const asyncValidator = useMemo(
		() =>
			createVoucherAsyncValidator({
				getSubtotalIdr: () => subtotalRef.current,
				getShippingCostIdr: () => shippingRef.current,
				onApply: (voucher) => onApplyRef.current(voucher),
				onClear: () => onClearRef.current(),
			}),
		[],
	);

	return (
		<div className={cn("space-y-2.5", className)}>
			<form.Field
				name="code"
				validators={{
					onChangeAsyncDebounceMs: debounceMs,
					onChangeAsync: async ({ value, signal }) =>
						asyncValidator({ value, signal }),
				}}
			>
				{(field) => {
					const rawError = field.state.meta.errors[0];
					const errorMessage =
						typeof rawError === "string"
							? rawError
							: rawError
								? String(rawError)
								: null;
					const isValidating = field.state.meta.isValidating;
					const hasValue = field.state.value.trim().length > 0;

					return (
						<div className="space-y-2">
							<Label
								htmlFor="checkout-voucher-code"
								className="text-xs uppercase tracking-wider text-muted-foreground"
							>
								Kode Voucher / Promo
							</Label>

							<div className="flex gap-2">
								<div className="relative flex-1">
									<Tag className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
									<Input
										id="checkout-voucher-code"
										type="text"
										value={field.state.value}
										onBlur={field.handleBlur}
										onChange={(e) =>
											field.handleChange(e.target.value.toUpperCase())
										}
										disabled={disabled}
										maxLength={MAX_VOUCHER_CODE_LENGTH}
										placeholder="CONTOH: NOCTURA10"
										aria-invalid={Boolean(errorMessage)}
										className={cn(
											"rounded-none pl-9 pr-8 font-mono text-xs uppercase tracking-wider",
											errorMessage && "border-destructive",
										)}
									/>
									{isValidating && (
										<Loader2
											aria-label="Memverifikasi voucher"
											className="absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground"
										/>
									)}
								</div>

								{hasValue && (
									<Button
										type="button"
										variant="outline"
										size="sm"
										disabled={disabled || isValidating}
										onClick={handleClear}
										aria-label="Hapus kode voucher"
										className="rounded-none px-3 text-xs uppercase tracking-wider"
									>
										<X className="h-3.5 w-3.5" />
									</Button>
								)}
							</div>

							{errorMessage && (
								<p role="alert" className="text-xs text-destructive">
									{errorMessage}
								</p>
							)}

							{!errorMessage && appliedVoucher && (
								<div className="flex items-center justify-between border border-border bg-secondary/40 px-3 py-2 text-xs">
									<div className="flex items-center gap-2">
										<Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
										<span className="font-mono font-medium">
											{appliedVoucher.code}
										</span>
										<Badge
											variant="secondary"
											className="rounded-none text-[10px]"
										>
											{appliedVoucher.discountType === "free_shipping"
												? "Gratis Ongkir"
												: appliedVoucher.discountType === "percentage"
													? `${appliedVoucher.discountValue}% OFF`
													: "Potongan Nominal"}
										</Badge>
									</div>
									<span className="font-mono font-medium text-emerald-700 dark:text-emerald-400">
										-{formatIdr(appliedVoucher.discountIdr)}
									</span>
								</div>
							)}
						</div>
					);
				}}
			</form.Field>
		</div>
	);
}
