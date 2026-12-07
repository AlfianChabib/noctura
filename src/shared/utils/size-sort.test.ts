import assert from "node:assert/strict";
import test from "node:test";
import { compareSizeLabels } from "./size-sort";

test("compareSizeLabels sorts single capital sizes, combo letter sizes, word sizes, single numbers, then compound numbers", () => {
	const input = [
		"29/30",
		"32",
		"M",
		"XS/S",
		"28/32",
		"NOSIEZE",
		"S",
		"28",
		"ONESIZE",
		"S/M",
		"30",
		"XS",
		"XL",
		"L",
		"28/30",
		"XXL",
		"M/L",
		"2XL",
		"XXS",
		"FREE SIZE",
		"L/XL",
	];

	const sorted = [...input].sort(compareSizeLabels);

	assert.deepEqual(sorted, [
		"XXS",
		"XS",
		"S",
		"M",
		"L",
		"XL",
		"XXL",
		"2XL",
		"XS/S",
		"S/M",
		"M/L",
		"L/XL",
		"ONESIZE",
		"NOSIEZE",
		"FREE SIZE",
		"28",
		"30",
		"32",
		"28/30",
		"28/32",
		"29/30",
	]);
});

test("compareSizeLabels handles numeric edge cases, extended X sizes, and other alpha labels", () => {
	const input = [
		"10",
		"8",
		"30/32",
		"28.5",
		"3XL",
		"XXXS",
		"2XS",
		"ONE SIZE",
		"NOSIZE",
		"PETITE",
		"EU 40",
		"EU 42",
	];

	const sorted = [...input].sort(compareSizeLabels);

	assert.deepEqual(sorted, [
		"XXXS",
		"2XS",
		"3XL",
		"ONE SIZE",
		"NOSIZE",
		"EU 40",
		"EU 42",
		"PETITE",
		"8",
		"10",
		"28.5",
		"30/32",
	]);
});
