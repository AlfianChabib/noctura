export interface OrderSuccessSearch {
	status?: "success" | "pending";
}

export function validateOrderSuccessSearch(
	search: Record<string, unknown>,
): OrderSuccessSearch {
	return {
		status:
			search.status === "pending" || search.status === "success"
				? search.status
				: undefined,
	};
}
