import { describe, expect, it } from 'vitest';
import { effective, groupOpen, recentlyChecked } from './grouping';
import type { CategoryRow, ItemRow } from './db/types';

const cat = (key: string, sort: number, id = key): CategoryRow => ({
	id,
	list_id: null,
	key,
	name_de: key,
	name_en: null,
	icon: 'x',
	color: '#000',
	sort_order: sort,
	updated_at: '',
	deleted_at: null,
	seq: 1
});
const item = (name: string, extra: Partial<ItemRow> = {}): ItemRow => ({
	id: name,
	list_id: 'L',
	name,
	name_norm: name.toLowerCase(),
	quantity: null,
	brand: null,
	store_id: null,
	note: null,
	category_id: null,
	override: null,
	status: 'open',
	created_by: 'u',
	created_at: '',
	added_by: 'u',
	added_at: '',
	checked_by: null,
	checked_at: null,
	updated_by: 'u',
	updated_at: '',
	deleted_at: null,
	seq: 1,
	...extra
});
const cats = [cat('milch', 2), cat('obst', 1), cat('sonstiges', 99)];

describe('effective', () => {
	it('uses saved values without an override', () => {
		const e = effective(item('A', { quantity: '1', brand: 'X' }));
		expect(e).toMatchObject({ quantity: '1', brand: 'X', once: false });
	});
	it('lets an override win, including an explicit null', () => {
		const e = effective(
			item('A', {
				quantity: '1',
				brand: 'X',
				store_id: 's1',
				override: { quantity: '3', brand: null }
			})
		);
		expect(e).toMatchObject({ quantity: '3', brand: null, store_id: 's1', once: true });
	});
	it('an empty override object is not "once"', () => {
		expect(effective(item('A', { override: {} })).once).toBe(false);
	});
});

describe('groupOpen', () => {
	it('groups by category in category order and sorts names', () => {
		const groups = groupOpen(
			[
				item('Milch', { category_id: 'milch' }),
				item('Birne', { category_id: 'obst' }),
				item('Apfel', { category_id: 'obst' })
			],
			cats
		);
		expect(groups.map((g) => g.category?.key)).toEqual(['obst', 'milch']);
		expect(groups[0].items.map((i) => i.name)).toEqual(['Apfel', 'Birne']);
	});
	it('puts uncategorised and unknown-category items under "sonstiges"', () => {
		const groups = groupOpen([item('Zeug'), item('Rätsel', { category_id: 'gone' })], cats);
		expect(groups).toHaveLength(1);
		expect(groups[0].category?.key).toBe('sonstiges');
		expect(groups[0].items).toHaveLength(2);
	});
	it('skips checked and deleted items and empty groups', () => {
		const groups = groupOpen(
			[item('A', { status: 'checked' }), item('B', { deleted_at: 'x' })],
			cats
		);
		expect(groups).toEqual([]);
	});
	it('filters by store but keeps items without a store; honours overrides', () => {
		const items = [
			item('Rewe-Ding', { store_id: 'rewe' }),
			item('Dm-Ding', { store_id: 'dm' }),
			item('Überall'),
			item('Heute dm', { store_id: 'rewe', override: { store_id: 'dm' } })
		];
		const names = (store: string) =>
			groupOpen(items, cats, store)
				.flatMap((g) => g.items)
				.map((i) => i.name)
				.sort();
		expect(names('rewe')).toEqual(['Rewe-Ding', 'Überall']);
		expect(names('dm')).toEqual(['Dm-Ding', 'Heute dm', 'Überall']);
	});
});

describe('recentlyChecked', () => {
	it('lists checked items newest first', () => {
		const r = recentlyChecked([
			item('Alt', { status: 'checked', checked_at: '2026-01-01T00:00:00Z' }),
			item('Neu', { status: 'checked', checked_at: '2026-02-01T00:00:00Z' }),
			item('Offen')
		]);
		expect(r.map((i) => i.name)).toEqual(['Neu', 'Alt']);
	});
});
