const SPECIAL_SIZE_PRIORITY = new Map<string, number>([
	["ONESIZE", 0],
	["OS", 0],
	["NOSIZE", 1],
	["NOSIEZE", 1],
	["NS", 1],
	["FREESIZE", 2],
	["FS", 2],
	["ALLSIZE", 3],
]);

const SINGLE_NUMBER_REGEX = /^\d+(?:\.\d+)?$/;
const COMPOUND_NUMBER_REGEX = /^\d+(?:\.\d+)?(?:\s*[/xX-]\s*\d+(?:\.\d+)?)+$/;

interface SizeSortKey {
	tier: number;
	ranks: number[];
	normalized: string;
}

/**
 * Returns the canonical rank for a single standard letter size token
 * (e.g. XXXS, XXS, 2XS, XS, S, M, L, XL, XXL, 2XL, XXXL, 3XL),
 * or null if the token is not a standard letter size.
 */
function getStandardLetterSizeRank(token: string): number | null {
	const normalized = token.trim().toUpperCase();
	if (normalized === "S") return 0;
	if (normalized === "M") return 2;
	if (normalized === "L") return 4;

	const repeatedXMatch = /^(X+)([SL])$/.exec(normalized);
	if (repeatedXMatch) {
		const xCount = repeatedXMatch[1].length;
		return repeatedXMatch[2] === "S" ? -2 * xCount : 4 + 2 * xCount;
	}

	const numberedXMatch = /^(\d+)X([SL])$/.exec(normalized);
	if (numberedXMatch) {
		const count = Number(numberedXMatch[1]);
		if (count >= 1) {
			return numberedXMatch[2] === "S" ? -2 * count + 1 : 4 + 2 * count + 1;
		}
	}

	return null;
}

function getSizeSortKey(sizeLabel: string): SizeSortKey {
	const normalized = sizeLabel.trim().toUpperCase();

	const singleLetterRank = getStandardLetterSizeRank(normalized);
	if (singleLetterRank !== null) {
		return { tier: 0, ranks: [singleLetterRank], normalized };
	}

	if (normalized.includes("/") || normalized.includes("-")) {
		const parts = normalized.split(/\s*[/-]\s*/).filter(Boolean);
		if (parts.length >= 2) {
			const partRanks = parts.map(getStandardLetterSizeRank);
			if (partRanks.every((rank): rank is number => rank !== null)) {
				return { tier: 1, ranks: partRanks, normalized };
			}
		}
	}

	const compact = normalized.replace(/[\s_-]+/g, "");
	const specialPriority = SPECIAL_SIZE_PRIORITY.get(compact);
	if (specialPriority !== undefined) {
		return { tier: 2, ranks: [specialPriority], normalized };
	}

	if (SINGLE_NUMBER_REGEX.test(normalized)) {
		return { tier: 3, ranks: [Number(normalized)], normalized };
	}

	if (COMPOUND_NUMBER_REGEX.test(normalized)) {
		const numbers = normalized.split(/\s*[/xX-]\s*/).map(Number);
		return { tier: 4, ranks: numbers, normalized };
	}

	// Other letter/word-prefixed sizes stay in the capital group before numeric/mixed-digit tail sizes
	if (!/^\d/.test(normalized)) {
		return { tier: 2, ranks: [4], normalized };
	}

	return { tier: 5, ranks: [], normalized };
}

function compareRankArrays(a: readonly number[], b: readonly number[]): number {
	const minLength = Math.min(a.length, b.length);
	for (let i = 0; i < minLength; i++) {
		if (a[i] !== b[i]) {
			return a[i] - b[i];
		}
	}
	return a.length - b.length;
}

/**
 * Compares two apparel size labels so capital/letter sizes come first
 * (single letter sizes, slash combo letter sizes, one-size/word sizes),
 * followed by numeric sizes (single numbers, then slash compound numbers).
 */
export function compareSizeLabels(a: string, b: string): number {
	const keyA = getSizeSortKey(a);
	const keyB = getSizeSortKey(b);

	if (keyA.tier !== keyB.tier) {
		return keyA.tier - keyB.tier;
	}

	const rankDiff = compareRankArrays(keyA.ranks, keyB.ranks);
	if (rankDiff !== 0) {
		return rankDiff;
	}

	const naturalDiff = keyA.normalized.localeCompare(keyB.normalized, "en", {
		numeric: true,
		sensitivity: "base",
	});
	if (naturalDiff !== 0) {
		return naturalDiff;
	}

	return a < b ? -1 : a > b ? 1 : 0;
}
