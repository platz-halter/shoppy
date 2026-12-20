/**
 * Quick-add input parser. Pure and unit-tested (parser.test.ts).
 *
 *   "2 Milch"  "2x Milch"  "Milch 2"  "500g Hack"  "Hack 500 g"  "1,5 l Milch"  "Milch @rewe"
 *
 * Anything that is not clearly a quantity or a store hint stays part of the name.
 */

export interface ParsedInput {
	name: string;
	quantity: string | null;
	/** Text after "@", to be resolved against the stores of the list (see matchStore). */
	storeQuery: string | null;
}

const UNIT = String.raw`(?:x|×|g|kg|ml|l|stk\.?|stück|pck\.?|pkg\.?|packung(?:en)?|dose(?:n)?|fl\.?|flasche(?:n)?|bund|bd\.?)`;
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const LEADING = new RegExp(`^(${NUM})\\s*(${UNIT})?\\s+(.+)$`, 'iu');
const TRAILING = new RegExp(`^(.+?)\\s+(${NUM})\\s*(${UNIT})?$`, 'iu');

function quantity(num: string, unit?: string): string {
	const u = unit?.toLowerCase();
	if (!u || u === 'x' || u === '×') return num;
	return `${num} ${u}`;
}

export function parseInput(raw: string): ParsedInput {
	let text = raw.trim().replace(/\s+/g, ' ');
	let storeQuery: string | null = null;

	const trailingStore = /\s@(\S+)$/.exec(text);
	const leadingStore = /^@(\S+)\s+/.exec(text);
	if (trailingStore) {
		storeQuery = trailingStore[1];
		text = text.slice(0, trailingStore.index).trim();
	} else if (leadingStore) {
		storeQuery = leadingStore[1];
		text = text.slice(leadingStore[0].length).trim();
	}

	let name = text;
	let qty: string | null = null;
	const lead = LEADING.exec(text);
	if (lead) {
		qty = quantity(lead[1], lead[2]);
		name = lead[3];
	} else {
		const trail = TRAILING.exec(text);
		if (trail) {
			qty = quantity(trail[2], trail[3]);
			name = trail[1];
		}
	}
	return { name: name.trim(), quantity: qty, storeQuery };
}

/** Resolve "@rewe" / "@dm" against stores by slug or by name prefix (case/diacritics-insensitive). */
export function matchStore<T extends { id: string; slug: string | null; name: string }>(
	query: string | null,
	stores: T[],
	norm: (s: string) => string
): T | null {
	if (!query) return null;
	const q = norm(query);
	return (
		stores.find((s) => s.slug === q) ??
		stores.find((s) => norm(s.name).startsWith(q) || (s.slug ?? '').startsWith(q)) ??
		null
	);
}
