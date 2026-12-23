import type { CategoryRow, ItemRow, Override } from './db/types';

/** Saved values with the one-time override ("Nur dieses Mal") laid on top. */
export function effective(item: ItemRow) {
	const o: Override = item.override ?? {};
	return {
		quantity: 'quantity' in o ? (o.quantity ?? null) : item.quantity,
		brand: 'brand' in o ? (o.brand ?? null) : item.brand,
		store_id: 'store_id' in o ? (o.store_id ?? null) : item.store_id,
		note: 'note' in o ? (o.note ?? null) : item.note,
		once: item.override !== null && Object.keys(item.override).length > 0
	};
}

export interface Group {
	category: CategoryRow | null;
	items: ItemRow[];
}

const byName = (a: ItemRow, b: ItemRow) => a.name.localeCompare(b.name, 'de');

/**
 * Open items grouped by category, in category order. With a store filter, items for that store
 * and items without a store (buyable anywhere) are shown.
 */
export function groupOpen(
	items: ItemRow[],
	categories: CategoryRow[],
	storeId: string | null = null
): Group[] {
	const ordered = [...categories]
		.filter((c) => !c.deleted_at)
		.sort((a, b) => a.sort_order - b.sort_order || a.name_de.localeCompare(b.name_de, 'de'));
	const fallback = ordered.find((c) => c.key === 'sonstiges') ?? null;
	const known = new Set(ordered.map((c) => c.id));

	const groups = new Map<string | null, ItemRow[]>();
	for (const item of items) {
		if (item.status !== 'open' || item.deleted_at) continue;
		if (storeId) {
			const s = effective(item).store_id;
			if (s !== null && s !== storeId) continue;
		}
		const key =
			item.category_id && known.has(item.category_id) ? item.category_id : (fallback?.id ?? null);
		groups.set(key, [...(groups.get(key) ?? []), item]);
	}
	const result: Group[] = [];
	for (const c of ordered) {
		const list = groups.get(c.id);
		if (list) result.push({ category: c, items: list.sort(byName) });
	}
	const loose = groups.get(null);
	if (loose) result.push({ category: null, items: loose.sort(byName) });
	return result;
}

export function recentlyChecked(items: ItemRow[]): ItemRow[] {
	return items
		.filter((i) => i.status === 'checked' && !i.deleted_at)
		.sort((a, b) => (b.checked_at ?? '').localeCompare(a.checked_at ?? ''));
}
