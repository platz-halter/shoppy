import { getLocale } from '#lib/paraglide/runtime.js';
import { m } from '#lib/paraglide/messages.js';
import type { CategoryRow } from './db/types';

export function categoryLabel(c: CategoryRow | null): string {
	if (!c) return m.category_other();
	return getLocale() === 'en' && c.name_en ? c.name_en : c.name_de;
}
