import { describe, expect, it } from 'vitest';
import { highlightRange, splitMatch } from './highlight';

describe('highlightRange', () => {
	it('matches at the start', () => {
		expect(splitMatch('Milch', 'mil')).toEqual({ before: '', match: 'Mil', after: 'ch' });
	});
	it('matches in the middle and prefers the start of a word', () => {
		expect(splitMatch('Hafermilch', 'milch')).toEqual({
			before: 'Hafer',
			match: 'milch',
			after: ''
		});
		expect(splitMatch('Vollmilch Milch', 'milch')).toEqual({
			before: 'Vollmilch ',
			match: 'Milch',
			after: ''
		});
	});
	it('ignores case and accents but points into the original text', () => {
		expect(splitMatch('Käse', 'kaese')).toEqual({ before: '', match: 'Käse', after: '' });
		expect(splitMatch('Käse', 'kae')).toEqual({ before: '', match: 'Kä', after: 'se' }); // ä = ae
		expect(splitMatch('Gemüse', 'ue')).toEqual({ before: 'Gem', match: 'ü', after: 'se' });
		expect(splitMatch('Café au Lait', 'cafe')).toEqual({
			before: '',
			match: 'Café',
			after: ' au Lait'
		});
	});
	it('handles ß as ss', () => {
		expect(splitMatch('Straßenkarte', 'strasse')).toEqual({
			before: '',
			match: 'Straße',
			after: 'nkarte'
		});
	});
	it('collapses whitespace like the matcher does', () => {
		expect(splitMatch('Rote  Beete', 'rote b')).toEqual({
			before: '',
			match: 'Rote  B',
			after: 'eete'
		});
	});
	it('returns null without a match or without a query', () => {
		expect(highlightRange('Milch', 'brot')).toBeNull();
		expect(highlightRange('Milch', '   ')).toBeNull();
		expect(splitMatch('Milch', 'brot')).toEqual({ before: 'Milch', match: '', after: '' });
	});
});
