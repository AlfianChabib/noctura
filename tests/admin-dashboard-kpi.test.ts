import assert from "node:assert/strict";
import test from "node:test";
import {
	formatDsrKpiSubtitle,
	formatInventoryKpiSubtitle,
	formatOrdersProcessingSubtitle,
	formatReturnsKpiSubtitle,
	getDashboardKpiAccess,
	getDsrKpiTone,
	getInventoryKpiTone,
	getReturnsTargetTab,
} from "@/lib/admin/dashboard-kpi";

test("TASK-802: RBAC query gating prevents HTTP 403 across all staff roles", () => {
	assert.deepEqual(getDashboardKpiAccess("admin"), {
		canReadOrders: true,
		canReadInventory: true,
		canReadReturns: true,
		canMonitorDsr: true,
		canReadPublishedProducts: false,
	});

	assert.deepEqual(getDashboardKpiAccess("warehouse_staff"), {
		canReadOrders: true,
		canReadInventory: true,
		canReadReturns: true,
		canMonitorDsr: false,
		canReadPublishedProducts: false,
	});

	assert.deepEqual(getDashboardKpiAccess("cs_staff"), {
		canReadOrders: true,
		canReadInventory: true,
		canReadReturns: true,
		canMonitorDsr: true,
		canReadPublishedProducts: false,
	});

	assert.deepEqual(getDashboardKpiAccess("merchandiser"), {
		canReadOrders: true,
		canReadInventory: true,
		canReadReturns: false,
		canMonitorDsr: false,
		canReadPublishedProducts: true,
	});

	assert.deepEqual(getDashboardKpiAccess("customer"), {
		canReadOrders: false,
		canReadInventory: false,
		canReadReturns: false,
		canMonitorDsr: false,
		canReadPublishedProducts: false,
	});
});

test("TASK-802: Returns KPI link targets warehouse QC tab vs CS review tab", () => {
	assert.equal(getReturnsTargetTab("warehouse_staff"), "item_shipped_back");
	assert.equal(getReturnsTargetTab("cs_staff"), "requested");
	assert.equal(getReturnsTargetTab("admin"), "requested");
});

test("TASK-802: Inventory and DSR KPI tones escalate accurately", () => {
	assert.equal(getInventoryKpiTone(2, 4), "danger");
	assert.equal(getInventoryKpiTone(0, 3), "warning");
	assert.equal(getInventoryKpiTone(0, 0), "neutral");

	assert.equal(getDsrKpiTone(2, 1), "danger");
	assert.equal(getDsrKpiTone(2, 0), "warning");
	assert.equal(getDsrKpiTone(0, 0), "neutral");
});

test("TASK-802: KPI breakdown subtitles format counts clearly", () => {
	assert.equal(
		formatOrdersProcessingSubtitle(4, 2),
		"4 perlu dikemas · 2 sedang dikemas",
	);
	assert.equal(
		formatInventoryKpiSubtitle(1, 5),
		"1 habis · 5 menipis < 5 unit",
	);
	assert.equal(
		formatReturnsKpiSubtitle(3, 1),
		"3 menunggu review CS · 1 siap QC gudang",
	);
	assert.equal(
		formatDsrKpiSubtitle({
			totalActive: 4,
			healthyCount: 2,
			warning24hCount: 1,
			breachedCount: 1,
		}),
		"1 urgent H-24j · 1 SLA terlewati",
	);
	assert.equal(
		formatDsrKpiSubtitle({
			totalActive: 3,
			healthyCount: 3,
			warning24hCount: 0,
			breachedCount: 0,
		}),
		"3 tiket aman (> 24 jam)",
	);
	assert.equal(
		formatDsrKpiSubtitle({
			totalActive: 0,
			healthyCount: 0,
			warning24hCount: 0,
			breachedCount: 0,
		}),
		"Tidak ada tiket DSR aktif",
	);
});
