import { normalizeName } from './normalize';

export interface Matchable {
	id: string;
	name: string;
	name_norm: string;
	status: 'open' | 'checked';
}

/** Suggestions for the quick-add field: prefix matches first, then "contains"; open before checked. */
export function suggest<T extends Matchable>(items: T[], input: string, limit = 6): T[] {
	const q = normalizeName(input);
	if (!q) return [];
	const rank = (i: T): number | null => {
		if (i.name_norm === q) return 0;
		if (i.name_norm.startsWith(q)) return 1;
		if (i.name_norm.split(' ').some((w) => w.startsWith(q))) return 2;
		if (i.name_norm.includes(q)) return 3;
		return null;
	};
	return items
		.map((i) => ({ i, r: rank(i) }))
		.filter((x): x is { i: T; r: number } => x.r !== null)
		.sort(
			(a, b) =>
				a.r - b.r ||
				Number(a.i.status === 'checked') - Number(b.i.status === 'checked') ||
				a.i.name.localeCompare(b.i.name, 'de')
		)
		.slice(0, limit)
		.map((x) => x.i);
}

export function findExact<T extends Matchable>(items: T[], name: string): T | undefined {
	const q = normalizeName(name);
	return q ? items.find((i) => i.name_norm === q) : undefined;
}
