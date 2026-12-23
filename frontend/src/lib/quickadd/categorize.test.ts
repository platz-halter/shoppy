import { describe, expect, it } from 'vitest';
import { guessCategory } from './categorize';

const cats = [
	'milch_kaese',
	'fleisch_fisch',
	'getraenke',
	'tiefkuehl',
	'obst_gemuese',
	'haushalt'
].map((key) => ({ id: `id-${key}`, key }));
const g = (name: string, memory?: Map<string, string>) => guessCategory(name, cats, memory);

describe('guessCategory', () => {
	it.each([
		['Milch', 'milch_kaese'],
		['Butter', 'milch_kaese'],
		['Hähnchenbrustfilet', 'fleisch_fisch'],
		['Orangensaft', 'getraenke'],
		['Äpfel', 'obst_gemuese'],
		['Klopapier', 'haushalt'],
		['Tiefkühlpizza', 'tiefkuehl']
	])('%s -> %s', (name, key) => {
		expect(g(name)).toBe(`id-${key}`);
	});

	it('does not let short keywords match inside longer words', () => {
		expect(g('Eistee')).toBe('id-getraenke'); // not frozen "eis"
		expect(g('Eis')).toBe('id-tiefkuehl');
	});

	it('returns null for unknown products and unknown categories', () => {
		expect(g('Zahnseide')).toBeNull();
		expect(guessCategory('Milch', [], undefined)).toBeNull();
	});

	it('prefers what the user chose before', () => {
		const memory = new Map([['milch', 'id-getraenke']]);
		expect(g('Milch', memory)).toBe('id-getraenke');
		expect(g('MILCH', memory)).toBe('id-getraenke');
	});
});
