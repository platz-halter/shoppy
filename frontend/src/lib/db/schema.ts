import Dexie, { type Table } from 'dexie';
import type {
	CategoryRow,
	ImageRow,
	ItemRow,
	ListRow,
	MemberRow,
	NameMemoryRow,
	OutboxEntry,
	PendingUpload,
	StoreRow,
	UserRow
} from './types';

export class ShoppyDB extends Dexie {
	lists!: Table<ListRow, string>;
	members!: Table<MemberRow, [string, string]>;
	items!: Table<ItemRow, string>;
	categories!: Table<CategoryRow, string>;
	stores!: Table<StoreRow, string>;
	images!: Table<ImageRow, string>;
	users!: Table<UserRow, string>;
	name_memory!: Table<NameMemoryRow, [string, string]>;
	outbox!: Table<OutboxEntry, number>;
	meta!: Table<{ key: string; value: unknown }, string>;
	pending_uploads!: Table<PendingUpload, string>;

	constructor(name = 'shoppy') {
		super(name);
		this.version(1).stores({
			lists: 'id',
			members: '[list_id+user_id], user_id',
			items: 'id, list_id, [list_id+status]',
			categories: 'id, list_id',
			stores: 'id, list_id',
			images: 'id, item_id, list_id',
			users: 'id',
			name_memory: '[user_id+name_norm]',
			outbox: '++id, op_id',
			meta: 'key',
			pending_uploads: 'id'
		});
	}

	/** Every table that mirrors server state (not the outbox / meta / pending uploads). */
	get synced(): Table[] {
		return [
			this.lists,
			this.members,
			this.items,
			this.categories,
			this.stores,
			this.images,
			this.users,
			this.name_memory
		];
	}
}
