import { normalizeName } from './normalize';

/**
 * Where the typed text matches inside a product name, as [start, end) offsets into the *original*
 * name (so "kaese" highlights "Käse" and "strasse" highlights "Straße"). Prefers a match at the
 * start of a word, like the suggestion ranking does. Null when there is no match.
 */
export function highlightRange(name: string, query: string): [number, number] | null {
	const q = normalizeName(query);
	if (!q) return null;

	// Normalise character by character, remembering which original character each one came from.
	let norm = '';
	const origin: number[] = [];
	let lastWasSpace = true; // also drops leading whitespace
	for (let i = 0; i < name.length; i++) {
		const ch = name[i];
		if (/\s/.test(ch)) {
			if (!lastWasSpace) {
				norm += ' ';
				origin.push(i);
			}
			lastWasSpace = true;
			continue;
		}
		lastWasSpace = false;
		for (const c of normalizeName(ch)) {
			norm += c;
			origin.push(i);
		}
	}

	let first = -1;
	let wordStart = -1;
	for (let from = 0; ;) {
		const at = norm.indexOf(q, from);
		if (at < 0) break;
		if (first < 0) first = at;
		if (at === 0 || norm[at - 1] === ' ') {
			wordStart = at;
			break;
		}
		from = at + 1;
	}
	const k = wordStart >= 0 ? wordStart : first;
	if (k < 0) return null;
	return [origin[k], origin[k + q.length - 1] + 1];
}

/** Split a name into the text before, inside and after the match (for rendering). */
export function splitMatch(
	name: string,
	query: string
): { before: string; match: string; after: string } {
	const r = highlightRange(name, query);
	if (!r) return { before: name, match: '', after: '' };
	return { before: name.slice(0, r[0]), match: name.slice(r[0], r[1]), after: name.slice(r[1]) };
}
