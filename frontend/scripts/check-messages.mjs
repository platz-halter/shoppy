// Fails when de.json and en.json do not have exactly the same keys (German is authored first).
import { readFileSync } from 'node:fs';

const load = (l) => Object.keys(JSON.parse(readFileSync(`messages/${l}.json`, 'utf8')));
const de = new Set(load('de'));
const en = new Set(load('en'));
const missingEn = [...de].filter((k) => !en.has(k));
const missingDe = [...en].filter((k) => !de.has(k));
if (missingEn.length || missingDe.length) {
	if (missingEn.length) console.error('Missing in en.json:', missingEn.join(', '));
	if (missingDe.length) console.error('Missing in de.json:', missingDe.join(', '));
	process.exit(1);
}
console.log(`messages ok (${de.size} keys)`);
