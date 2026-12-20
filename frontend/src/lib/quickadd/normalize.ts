/**
 * Matching key for product names. Mirrors the server's `normalize_name` (backend/src/shoppy/sync/ops.py):
 * casefold, ä/ö/ü -> ae/oe/ue, other diacritics stripped, whitespace collapsed.
 * The server is authoritative for uniqueness; this is for matching and optimistic local rows.
 */
export function normalizeName(name: string): string {
	let s = name.normalize('NFC').toLowerCase().replace(/ß/g, 'ss');
	s = s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue');
	s = s.normalize('NFKD').replace(/\p{M}/gu, '');
	return s.replace(/\s+/g, ' ').trim();
}
