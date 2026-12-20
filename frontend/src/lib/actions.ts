/** User intents -> ops. UI code calls these; they never touch the network themselves. */
import { m } from '#lib/paraglide/messages.js';
import type { ItemFields, ItemRow, Override } from './db/types';
import { engine, db } from './sync/index.js';
import { showToast } from './toast';
import { uuid } from './util';
import { findExact } from './quickadd/matcher';
import { normalizeName } from './quickadd/normalize';
import { guessCategory } from './quickadd/categorize';
import { matchStore, parseInput } from './quickadd/parser';

const op = <T extends object>(o: T) => ({ op_id: uuid(), ...o });

export async function createList(name: string): Promise<string> {
	const id = uuid();
	await engine.enqueue(op({ type: 'list.create' as const, list: { id, name: name.trim() } }));
	return id;
}
export const renameList = (id: string, name: string) =>
	engine.enqueue(op({ type: 'list.update' as const, list_id: id, fields: { name: name.trim() } }));
export const deleteList = (id: string) =>
	engine.enqueue(op({ type: 'list.delete' as const, list_id: id }));

export const updateItem = (id: string, fields: ItemFields) =>
	engine.enqueue(op({ type: 'item.update' as const, item_id: id, fields }));
export const setOverride = (id: string, override: Override | null) =>
	engine.enqueue(op({ type: 'item.override' as const, item_id: id, override }));
export const readdItem = (id: string) =>
	engine.enqueue(op({ type: 'item.readd' as const, item_id: id }));
export const uncheckItem = (id: string) =>
	engine.enqueue(op({ type: 'item.uncheck' as const, item_id: id }));
export const deleteItem = (id: string) =>
	engine.enqueue(op({ type: 'item.delete' as const, item_id: id }));

/** Tick an item off and offer a short "Rückgängig" window. */
export async function checkItem(item: Pick<ItemRow, 'id' | 'name'>): Promise<void> {
	await engine.enqueue(op({ type: 'item.check' as const, item_id: item.id }));
	showToast(m.item_checked({ name: item.name }), {
		actionLabel: m.undo(),
		onAction: () => void uncheckItem(item.id)
	});
}

export const createCategory = (
	listId: string,
	c: { name: string; icon: string; color: string }
): Promise<string> => {
	const id = uuid();
	return engine
		.enqueue(
			op({
				type: 'category.upsert' as const,
				category: { id, list_id: listId, name_de: c.name.trim(), icon: c.icon, color: c.color }
			})
		)
		.then(() => id);
};

export type AddResult =
	{ kind: 'created' | 'readded' | 'exists'; id: string; name: string } | { kind: 'ignored' };

/**
 * The quick-add pipeline: parse "2 Milch @rewe", reuse an existing product of this list when the
 * name matches (re-adding it if it was ticked off), otherwise create it with a guessed category.
 */
let addChain: Promise<unknown> = Promise.resolve();

/** Serialised: a second entry typed right after the first must see the first one's item. */
export function addFromInput(listId: string, text: string): Promise<AddResult> {
	const run = addChain.then(() => addNow(listId, text));
	addChain = run.catch(() => undefined);
	return run;
}

async function addNow(listId: string, text: string): Promise<AddResult> {
	const parsed = parseInput(text);
	if (!normalizeName(parsed.name)) return { kind: 'ignored' };

	const [items, categories, stores, memory] = await Promise.all([
		db.items.where('list_id').equals(listId).toArray(),
		db.categories.filter((c) => c.list_id === null || c.list_id === listId).toArray(),
		db.stores.filter((s) => s.list_id === null || s.list_id === listId).toArray(),
		db.name_memory.toArray()
	]);
	const store = matchStore(parsed.storeQuery, stores, normalizeName);
	const existing = findExact(items, parsed.name);

	if (existing) {
		const fields: ItemFields = {};
		if (parsed.quantity) fields.quantity = parsed.quantity;
		if (store) fields.store_id = store.id;
		const wasChecked = existing.status === 'checked';
		if (wasChecked) await readdItem(existing.id);
		if (Object.keys(fields).length) await updateItem(existing.id, fields);
		return { kind: wasChecked ? 'readded' : 'exists', id: existing.id, name: existing.name };
	}

	const id = uuid();
	const mem = new Map(memory.map((r) => [r.name_norm, r.category_id]));
	const category_id = guessCategory(parsed.name, categories, mem);
	await engine.enqueue(
		op({
			type: 'item.create' as const,
			item: {
				id,
				list_id: listId,
				name: parsed.name,
				...(parsed.quantity ? { quantity: parsed.quantity } : {}),
				...(store ? { store_id: store.id } : {}),
				...(category_id ? { category_id } : {})
			}
		})
	);
	return { kind: 'created', id, name: parsed.name };
}
