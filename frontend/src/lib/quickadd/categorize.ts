import { normalizeName } from './normalize';

/**
 * Keyword map used only when the user has no remembered category for a name.
 * Keywords are normalised (see normalizeName). Words of 5+ letters match as a word prefix
 * ("hahnchen" matches "hahnchenbrustfilet"); shorter ones must be the whole word, so that
 * "eis" does not catch "eistee".
 */
const KEYWORDS: Record<string, string[]> = {
	obst_gemuese: [
		'apfel',
		'aepfel',
		'banane',
		'tomate',
		'gurke',
		'paprika',
		'zwiebel',
		'kartoffel',
		'karotte',
		'moehre',
		'salat',
		'zitrone',
		'orange',
		'birne',
		'traube',
		'beere',
		'erdbeere',
		'brokkoli',
		'zucchini',
		'pilz',
		'champignon',
		'knoblauch',
		'lauch',
		'spinat',
		'avocado',
		'kiwi',
		'mango',
		'kohl',
		'gemuese',
		'obst',
		'ingwer',
		'petersilie',
		'basilikum',
		'radieschen',
		'aubergine',
		'melone',
		'ananas',
		'kuerbis',
		'sellerie',
		'fenchel'
	],
	brot_backwaren: [
		'brot',
		'broetchen',
		'semmel',
		'toast',
		'brezel',
		'croissant',
		'kuchen',
		'baguette',
		'toastbrot',
		'bagel'
	],
	milch_kaese: [
		'milch',
		'kaese',
		'joghurt',
		'jogurt',
		'butter',
		'sahne',
		'quark',
		'margarine',
		'ayran',
		'frischkaese',
		'mozzarella',
		'skyr',
		'schmand',
		'parmesan',
		'gouda',
		'feta',
		'kefir',
		'eier'
	],
	fleisch_fisch: [
		'wurst',
		'schinken',
		'haehnchen',
		'huhn',
		'hack',
		'hackfleisch',
		'schnitzel',
		'lachs',
		'fisch',
		'bacon',
		'salami',
		'steak',
		'speck',
		'pute',
		'garnelen',
		'thunfisch',
		'fleisch',
		'bratwurst',
		'leberkaese'
	],
	tiefkuehl: [
		'tiefkuehl',
		'pizza',
		'eis',
		'pommes',
		'fischstaebchen',
		'rahmspinat',
		'tk',
		'eiscreme'
	],
	konserven: [
		'dose',
		'konserve',
		'suppe',
		'ravioli',
		'bohnen',
		'mais',
		'linsen',
		'kichererbsen',
		'kokosmilch',
		'passierte',
		'tomatenmark',
		'eintopf',
		'fertiggericht'
	],
	nudeln_reis: [
		'nudel',
		'nudeln',
		'spaghetti',
		'pasta',
		'reis',
		'couscous',
		'bulgur',
		'penne',
		'fusilli',
		'tortellini'
	],
	backzutaten: [
		'mehl',
		'zucker',
		'backpulver',
		'hefe',
		'vanille',
		'puderzucker',
		'speisestaerke',
		'natron',
		'gelatine'
	],
	gewuerze_saucen: [
		'salz',
		'pfeffer',
		'oel',
		'olivenoel',
		'essig',
		'senf',
		'ketchup',
		'mayo',
		'mayonnaise',
		'sosse',
		'sauce',
		'gewuerz',
		'curry',
		'zimt',
		'sojasauce',
		'bruehe'
	],
	fruehstueck: [
		'marmelade',
		'honig',
		'nutella',
		'muesli',
		'cornflakes',
		'haferflocken',
		'erdnussbutter',
		'aufstrich',
		'cerealien',
		'konfituere'
	],
	suesses_snacks: [
		'schokolade',
		'chips',
		'gummibaerchen',
		'kekse',
		'keks',
		'bonbon',
		'riegel',
		'nuss',
		'nuesse',
		'popcorn',
		'salzstangen',
		'lakritz',
		'snack',
		'schoko'
	],
	getraenke: [
		'wasser',
		'saft',
		'cola',
		'limo',
		'sprudel',
		'fanta',
		'sprite',
		'eistee',
		'schorle',
		'getraenk',
		'mate',
		'orangensaft',
		'apfelsaft'
	],
	alkohol: [
		'bier',
		'wein',
		'sekt',
		'prosecco',
		'vodka',
		'whisky',
		'gin',
		'rum',
		'likoer',
		'radler',
		'weizen'
	],
	kaffee_tee: ['kaffee', 'tee', 'kakao', 'espresso', 'kapseln', 'kaffeebohnen'],
	drogerie: [
		'shampoo',
		'duschgel',
		'zahnpasta',
		'zahnbuerste',
		'deo',
		'seife',
		'creme',
		'rasierer',
		'tampons',
		'binden',
		'wattepads',
		'haarspray',
		'sonnencreme',
		'mundspuelung'
	],
	haushalt: [
		'klopapier',
		'toilettenpapier',
		'kuechenrolle',
		'spuelmittel',
		'waschmittel',
		'muellbeutel',
		'muellsack',
		'schwamm',
		'reiniger',
		'taschentuecher',
		'alufolie',
		'backpapier',
		'batterien',
		'gluehbirne',
		'kerzen',
		'spuelmaschinentabs',
		'weichspueler',
		'frischhaltefolie'
	],
	baby: ['windeln', 'babynahrung', 'feuchttuecher', 'baby', 'schnuller'],
	tierbedarf: ['katzenfutter', 'hundefutter', 'katzenstreu', 'futter', 'leckerli', 'vogelfutter'],
	gesundheit: [
		'aspirin',
		'ibuprofen',
		'pflaster',
		'vitamin',
		'vitamine',
		'tabletten',
		'hustensaft',
		'nasenspray',
		'paracetamol',
		'halstabletten'
	]
};

function matches(token: string, keyword: string): boolean {
	return keyword.length >= 5 ? token.startsWith(keyword) : token === keyword;
}

export interface CategoryLike {
	id: string;
	key: string | null;
}

/** Category for a product name: the user's own memory first, then the keyword map, else null. */
export function guessCategory(
	name: string,
	categories: CategoryLike[],
	memory?: ReadonlyMap<string, string>
): string | null {
	const norm = normalizeName(name);
	const remembered = memory?.get(norm);
	if (remembered) return remembered;
	const tokens = norm.split(' ');
	// The longest matching keyword wins ("orangensaft" beats "orange").
	let best: { key: string; len: number } | null = null;
	for (const [key, words] of Object.entries(KEYWORDS)) {
		for (const w of words) {
			if (tokens.some((t) => matches(t, w)) && (!best || w.length > best.len)) {
				best = { key, len: w.length };
			}
		}
	}
	if (best) return categories.find((c) => c.key === best.key)?.id ?? null;
	return null;
}
