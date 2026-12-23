import { describe, expect, it } from 'vitest';
import { matchStore, parseInput } from './parser';
import { normalizeName } from './normalize';

const p = (s: string) => {
	const r = parseInput(s);
	return [r.name, r.quantity, r.storeQuery];
};

describe('parseInput', () => {
	it.each([
		['Milch', ['Milch', null, null]],
		['2 Milch', ['Milch', '2', null]],
		['2x Milch', ['Milch', '2', null]],
		['2 x Milch', ['Milch', '2', null]],
		['2× Milch', ['Milch', '2', null]],
		['Milch 2', ['Milch', '2', null]],
		['Milch 2x', ['Milch', '2', null]],
		['500g Hack', ['Hack', '500 g', null]],
		['500 g Hack', ['Hack', '500 g', null]],
		['Hack 500 g', ['Hack', '500 g', null]],
		['Hack 500g', ['Hack', '500 g', null]],
		['1,5 l Milch', ['Milch', '1,5 l', null]],
		['1.5l Milch', ['Milch', '1.5 l', null]],
		['1 kg Mehl', ['Mehl', '1 kg', null]],
		['3 Bund Petersilie', ['Petersilie', '3 bund', null]],
		['6 Stück Eier', ['Eier', '6 stück', null]],
		['2 Dosen Mais', ['Mais', '2 dosen', null]]
	])('%s', (input, expected) => {
		expect(p(input)).toEqual(expected);
	});

	it('does not mistake the start of a word for a unit', () => {
		expect(p('2 Gurken')).toEqual(['Gurken', '2', null]);
		expect(p('2 Flaschen Wasser')).toEqual(['Wasser', '2 flaschen', null]);
		expect(p('1 Landjäger')).toEqual(['Landjäger', '1', null]);
	});

	it('leaves numbers that are part of the name alone', () => {
		expect(p('Milch 3,5%')).toEqual(['Milch 3,5%', null, null]);
		expect(p('7up')).toEqual(['7up', null, null]);
		expect(p('500g')).toEqual(['500g', null, null]);
		expect(p('2')).toEqual(['2', null, null]);
	});

	it('trims and collapses whitespace', () => {
		expect(p('  2   Milch  ')).toEqual(['Milch', '2', null]);
	});

	it('reads a store hint at the end or the start', () => {
		expect(p('Milch @rewe')).toEqual(['Milch', null, 'rewe']);
		expect(p('2 Milch @dm')).toEqual(['Milch', '2', 'dm']);
		expect(p('@aldi Butter 250g')).toEqual(['Butter', '250 g', 'aldi']);
		expect(p('me@mail')).toEqual(['me@mail', null, null]);
	});
});

describe('matchStore', () => {
	const stores = [
		{ id: '1', slug: 'rewe', name: 'REWE' },
		{ id: '2', slug: 'denns', name: "denn's Biomarkt" },
		{ id: '3', slug: 'dm', name: 'dm' },
		{ id: '4', slug: 'rossmann', name: 'Rossmann' }
	];
	it('matches by slug, then by name prefix', () => {
		expect(matchStore('rewe', stores, normalizeName)?.id).toBe('1');
		expect(matchStore('ROSS', stores, normalizeName)?.id).toBe('4');
		expect(matchStore('denn', stores, normalizeName)?.id).toBe('2');
		expect(matchStore('dm', stores, normalizeName)?.id).toBe('3');
		expect(matchStore('lidl', stores, normalizeName)).toBeNull();
		expect(matchStore(null, stores, normalizeName)).toBeNull();
	});
});
