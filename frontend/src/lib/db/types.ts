/** Row shapes as delivered by GET /api/sync and the WebSocket (see docs/PLAN.md section 3). */

export type Iso = string;

export interface ListRow {
	id: string;
	name: string;
	icon: string | null;
	color: string | null;
	owner_id: string;
	created_at: Iso;
	updated_at: Iso;
	deleted_at: Iso | null;
	seq: number;
}

export interface MemberRow {
	list_id: string;
	user_id: string;
	role: 'owner' | 'editor';
	added_by: string;
	added_at: Iso;
	deleted_at: Iso | null;
	seq: number;
}

export interface Override {
	quantity?: string | null;
	brand?: string | null;
	store_id?: string | null;
	note?: string | null;
}

export interface ItemRow {
	id: string;
	list_id: string;
	name: string;
	name_norm: string;
	quantity: string | null;
	brand: string | null;
	store_id: string | null;
	note: string | null;
	category_id: string | null;
	override: Override | null;
	status: 'open' | 'checked';
	created_by: string;
	created_at: Iso;
	added_by: string;
	added_at: Iso;
	checked_by: string | null;
	checked_at: Iso | null;
	updated_by: string;
	updated_at: Iso;
	deleted_at: Iso | null;
	seq: number;
	/** Client-only: override in effect when the item was checked, so an optimistic undo can restore it. */
	_prev_override?: Override | null;
}

export interface CategoryRow {
	id: string;
	list_id: string | null;
	key: string | null;
	name_de: string;
	name_en: string | null;
	icon: string;
	color: string;
	sort_order: number;
	updated_at: Iso;
	deleted_at: Iso | null;
	seq: number;
}

export interface StoreRow {
	id: string;
	list_id: string | null;
	slug: string | null;
	name: string;
	bg_color: string;
	fg_color: string;
	monogram: string;
	sort_order: number;
	updated_at: Iso;
	deleted_at: Iso | null;
	seq: number;
}

export interface ImageRow {
	id: string;
	item_id: string;
	list_id: string;
	uploaded_by: string;
	created_at: Iso;
	width: number;
	height: number;
	deleted_at: Iso | null;
	seq: number;
}

export interface UserRow {
	id: string;
	username: string;
	display_name: string;
	avatar_color: string;
}

export interface NameMemoryRow {
	user_id: string;
	name_norm: string;
	category_id: string;
	updated_at: Iso;
	seq: number;
}

export interface Me extends UserRow {
	locale: 'de' | 'en';
	theme: 'system' | 'light' | 'dark';
}

export interface SyncPayload {
	seq: number;
	lists: ListRow[];
	members: MemberRow[];
	items: ItemRow[];
	categories: CategoryRow[];
	stores: StoreRow[];
	images: ImageRow[];
	users: UserRow[];
	name_memory: NameMemoryRow[];
	removed_lists: string[];
}

/** Protocol operations (docs/PLAN.md section 4). */
type Base = { op_id: string };
export type ItemFields = Partial<
	Pick<ItemRow, 'name' | 'quantity' | 'brand' | 'store_id' | 'note' | 'category_id'>
>;
export type Op =
	| (Base & {
			type: 'list.create';
			list: { id: string; name: string; icon?: string; color?: string };
	  })
	| (Base & {
			type: 'list.update';
			list_id: string;
			fields: { name?: string; icon?: string | null; color?: string | null };
	  })
	| (Base & { type: 'list.delete'; list_id: string })
	| (Base & {
			type: 'item.create';
			item: { id: string; list_id: string; name: string } & ItemFields;
	  })
	| (Base & { type: 'item.update'; item_id: string; fields: ItemFields })
	| (Base & { type: 'item.override'; item_id: string; override: Override | null })
	| (Base & { type: 'item.check'; item_id: string })
	| (Base & { type: 'item.uncheck'; item_id: string })
	| (Base & { type: 'item.readd'; item_id: string })
	| (Base & { type: 'item.delete'; item_id: string })
	| (Base & {
			type: 'category.upsert';
			category: {
				id: string;
				list_id: string;
				name_de: string;
				name_en?: string | null;
				icon: string;
				color: string;
				sort_order?: number;
			};
	  })
	| (Base & { type: 'category.delete'; category_id: string });

export interface OpResult {
	op_id: string;
	status: 'applied' | 'duplicate' | 'rejected';
	error?: string | null;
	alias?: Record<string, string> | null;
}

export interface OutboxEntry {
	id?: number;
	op_id: string;
	op: Op;
	created_at: Iso;
}

export interface PendingUpload {
	id: string;
	item_id: string;
	list_id: string;
	blob: Blob;
	created_at: Iso;
}
