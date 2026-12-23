import { describe, expect, it } from 'vitest';
import { normalizeName } from './normalize';

describe('normalizeName (must match the Python implementation)', () => {
	it.each([
		['Käse', 'kaese'],
		['  Hähnchen   Brust ', 'haehnchen brust'],
		['MILCH', 'milch'],
		['Straße', 'strasse'],
		['Crème fraîche', 'creme fraiche']
	])('%s -> %s', (input, expected) => {
		expect(normalizeName(input)).toBe(expected);
	});

	it('keeps different products apart', () => {
		expect(normalizeName('Milch')).not.toBe(normalizeName('Milch laktosefrei'));
	});
});
