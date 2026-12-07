import {
	rowPaginationFeature,
	rowSortingFeature,
	tableFeatures,
} from "@tanstack/react-table";

export const adminSortPaginateTableFeatures = tableFeatures({
	rowSortingFeature,
	rowPaginationFeature,
});

export const adminPaginateTableFeatures = tableFeatures({
	rowPaginationFeature,
});
