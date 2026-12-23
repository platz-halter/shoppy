import { describe, expect, it } from 'vitest';
import { findExact, suggest, type Matchable } from './matcher';
import { normalizeName } from './normalize';

const item = (name: string, status: Matchable['status'] = 'open'): Matchable => ({
	id: name,
	name,
	name_norm: normalizeName(name),
	status
});
const items = [
	item('Milch'),
	item('Hafermilch', 'checked'),
	item('Milchreis'),
	item('Butter', 'checked'),
	item('Käse'),
	item('Kokosmilch'),
	item('Mozzarella')
];

describe('suggest', () => {
	it('puts prefix matches before word-start and contains matches', () => {
		expect(suggest(items, 'milch').map((i) => i.name)).toEqual([
			'Milch',
			'Milchreis',
			'Kokosmilch', // open before checked at equal relevance
			'Hafermilch'
		]);
	});
	it('is case and umlaut insensitive', () => {
		expect(suggest(items, 'KAE').map((i) => i.name)).toEqual(['Käse']);
		expect(suggest(items, 'käs').map((i) => i.name)).toEqual(['Käse']);
	});
	it('returns nothing for blank input and respects the limit', () => {
		expect(suggest(items, '  ')).toEqual([]);
		expect(suggest(items, 'm', 2)).toHaveLength(2);
	});
	it('ranks open items before checked ones at equal relevance', () => {
		const r = suggest([item('Brot', 'checked'), item('Brötchen'), item('Brie')], 'br');
		expect(r[r.length - 1].name).toBe('Brot');
	});
});

describe('findExact', () => {
	it('matches regardless of case and umlauts', () => {
		expect(findExact(items, 'kaese')?.name).toBe('Käse');
		expect(findExact(items, 'MILCH')?.name).toBe('Milch');
		expect(findExact(items, 'Mil')).toBeUndefined();
		expect(findExact(items, '')).toBeUndefined();
	});
});
