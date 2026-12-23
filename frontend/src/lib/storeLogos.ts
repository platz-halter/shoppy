import { writable } from 'svelte/store';

/** Slugs of stores for which the user dropped a logo file into /data/store-logos. */
export const logoSlugs = writable<Set<string>>(
	new Set(JSON.parse(globalThis.localStorage?.getItem('shoppy.logos') ?? '[]') as string[])
);

export async function refreshLogos(): Promise<void> {
	try {
		const r = await fetch('/api/store-logos', { credentials: 'same-origin' });
		if (!r.ok) return;
		const { slugs } = (await r.json()) as { slugs: string[] };
		globalThis.localStorage?.setItem('shoppy.logos', JSON.stringify(slugs));
		logoSlugs.set(new Set(slugs));
	} catch {
		/* offline: keep the cached list */
	}
}
