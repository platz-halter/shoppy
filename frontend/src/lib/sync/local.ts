/**
 * Optimistic local effects of ops. The same reducers run (a) when the user acts and (b) again on
 * top of every server payload for ops still waiting in the outbox, so pending changes never
 * flicker away. They must be idempotent: they set values, they do not toggle.
 */
import { normalizeName } from '../quickadd/normalize';
import { nowIso } from '../util';
import type { ShoppyDB } from '../db/schema';
import type { Op } from '../db/types';

export async function applyOpLocally(db: ShoppyDB, op: Op, meId: string): Promise<void> {
	const now = nowIso();
	switch (op.type) {
		case 'list.create': {
			if (await db.lists.get(op.list.id)) return;
			await db.lists.put({
				id: op.list.id,
				name: op.list.name,
				icon: op.list.icon ?? null,
				color: op.list.color ?? null,
				owner_id: meId,
				created_at: now,
				updated_at: now,
				deleted_at: null,
				seq: 0
			});
			await db.members.put({
				list_id: op.list.id,
				user_id: meId,
				role: 'owner',
				added_by: meId,
				added_at: now,
				deleted_at: null,
				seq: 0
			});
			return;
		}
		case 'list.update':
			await db.lists
				.where('id')
				.equals(op.list_id)
				.modify((l) => {
					Object.assign(l, op.fields);
				});
			return;
		case 'list.delete':
			await purgeList(db, op.list_id);
			return;
		case 'item.create': {
			const i = op.item;
			if (await db.items.get(i.id)) return;
			await db.items.put({
				id: i.id,
				list_id: i.list_id,
				name: i.name.trim(),
				name_norm: normalizeName(i.name),
				quantity: i.quantity ?? null,
				brand: i.brand ?? null,
				store_id: i.store_id ?? null,
				note: i.note ?? null,
				category_id: i.category_id ?? null,
				override: null,
				status: 'open',
				created_by: meId,
				created_at: now,
				added_by: meId,
				added_at: now,
				checked_by: null,
				checked_at: null,
				updated_by: meId,
				updated_at: now,
				deleted_at: null,
				seq: 0
			});
			return;
		}
		case 'item.update':
			await db.items
				.where('id')
				.equals(op.item_id)
				.modify((it) => {
					Object.assign(it, op.fields);
					if (op.fields.name !== undefined) {
						it.name = op.fields.name.trim();
						it.name_norm = normalizeName(op.fields.name);
					}
					it.updated_by = meId;
					it.updated_at = now;
				});
			return;
		case 'item.override':
			await db.items
				.where('id')
				.equals(op.item_id)
				.modify((it) => {
					it.override = op.override && Object.keys(op.override).length ? op.override : null;
				});
			return;
		case 'item.check':
			await db.items
				.where('id')
				.equals(op.item_id)
				.modify((it) => {
					if (it.status === 'checked') return;
					it._prev_override = it.override;
					it.status = 'checked';
					it.checked_by = meId;
					it.checked_at = now;
					it.override = null; // one-time overrides end with the purchase
				});
			return;
		case 'item.uncheck':
			await db.items
				.where('id')
				.equals(op.item_id)
				.modify((it) => {
					if (it.status === 'open') return;
					it.status = 'open';
					it.checked_by = null;
					it.checked_at = null;
					it.override = it._prev_override ?? null;
				});
			return;
		case 'item.readd':
			await db.items
				.where('id')
				.equals(op.item_id)
				.modify((it) => {
					if (it.status === 'open') return;
					it.status = 'open';
					it.added_by = meId;
					it.added_at = now;
					it.checked_by = null;
					it.checked_at = null;
					it.override = null;
				});
			return;
		case 'item.delete':
			await db.items.delete(op.item_id);
			await db.images.where('item_id').equals(op.item_id).delete();
			return;
		case 'category.upsert': {
			const c = op.category;
			await db.categories.put({
				id: c.id,
				list_id: c.list_id,
				key: null,
				name_de: c.name_de,
				name_en: c.name_en ?? null,
				icon: c.icon,
				color: c.color,
				sort_order: c.sort_order ?? 100,
				updated_at: now,
				deleted_at: null,
				seq: 0
			});
			return;
		}
		case 'category.delete':
			await db.categories.delete(op.category_id);
			return;
	}
}

/** Remove a list and everything that belongs to it from the local mirror. */
export async function purgeList(db: ShoppyDB, listId: string): Promise<void> {
	await db.lists.delete(listId);
	await db.members.where('list_id').equals(listId).delete();
	await db.items.where('list_id').equals(listId).delete();
	await db.images.where('list_id').equals(listId).delete();
	await db.categories.where('list_id').equals(listId).delete();
	await db.stores.where('list_id').equals(listId).delete();
}
