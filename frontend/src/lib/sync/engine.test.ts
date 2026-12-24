import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { ShoppyDB } from '../db/schema';
import type { ItemRow, Me, Op, OpResult, SyncPayload } from '../db/types';
import { SyncEngine, type WebSocketLike } from './engine';

const ME: Me = {
	id: 'u-anna',
	username: 'anna',
	display_name: 'Anna',
	avatar_color: '#e91e63',
	locale: 'de',
	theme: 'system'
};

const emptyPayload = (seq: number, extra: Partial<SyncPayload> = {}): SyncPayload => ({
	seq,
	lists: [],
	members: [],
	items: [],
	categories: [],
	stores: [],
	images: [],
	users: [],
	name_memory: [],
	removed_lists: [],
	...extra
});

const serverItem = (id: string, extra: Partial<ItemRow> = {}): ItemRow => ({
	id,
	list_id: 'L1',
	name: 'Milch',
	name_norm: 'milch',
	quantity: null,
	brand: null,
	store_id: null,
	note: null,
	category_id: null,
	override: null,
	status: 'open',
	created_by: 'u-ben',
	created_at: '2026-01-01T00:00:00Z',
	added_by: 'u-ben',
	added_at: '2026-01-01T00:00:00Z',
	checked_by: null,
	checked_at: null,
	updated_by: 'u-ben',
	updated_at: '2026-01-01T00:00:00Z',
	deleted_at: null,
	seq: 5,
	...extra
});

class FakeWS implements WebSocketLike {
	static instances: FakeWS[] = [];
	onopen: WebSocketLike['onopen'] = null;
	onmessage: WebSocketLike['onmessage'] = null;
	onclose: WebSocketLike['onclose'] = null;
	onerror: WebSocketLike['onerror'] = null;
	closed = false;
	constructor(public url: string) {
		FakeWS.instances.push(this);
	}
	close() {
		this.closed = true;
		this.onclose?.({ code: 1000 });
	}
	open() {
		this.onopen?.({});
	}
	push(p: SyncPayload) {
		this.onmessage?.({ data: JSON.stringify({ type: 'changes', ...p }) });
	}
	drop(code = 1006) {
		this.onclose?.({ code });
	}
}

/** A scriptable stand-in for the server's three endpoints. */
class FakeServer {
	online = true;
	status: number | null = null; // force a status for /api/ops
	opsLog: Op[][] = [];
	syncPayload: SyncPayload = emptyPayload(0);
	respond: (op: Op) => OpResult = (op) => ({ op_id: op.op_id, status: 'applied' });
	/** Runs while an /api/ops request is in flight (models the user acting mid-request). */
	duringOps: (() => Promise<void>) | null = null;
	fetch = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
		if (!this.online) throw new TypeError('network down');
		const u = url;
		if (u.endsWith('/api/me')) return json(ME);
		if (u.includes('/api/sync')) return json(this.syncPayload);
		if (u.endsWith('/api/ops')) {
			if (this.status) return new Response('nope', { status: this.status });
			const ops = (JSON.parse(init?.body as string) as { ops: Op[] }).ops;
			this.opsLog.push(ops);
			if (this.duringOps) {
				const hook = this.duringOps;
				this.duringOps = null;
				await hook();
			}
			return json({ results: ops.map(this.respond), seq: 1 });
		}
		throw new Error('unexpected ' + u);
	});
}
const json = (b: unknown) =>
	new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });

let n = 0;
async function setup(opts: { start?: boolean } = {}) {
	const db = new ShoppyDB(`test-${++n}`);
	const server = new FakeServer();
	FakeWS.instances = [];
	const onRejected = vi.fn();
	const engine = new SyncEngine({
		db,
		fetch: server.fetch as unknown as typeof fetch,
		wsFactory: (url) => new FakeWS(url),
		wsBase: () => 'ws://test',
		onRejected,
		retryMs: { min: 5, max: 20 }
	});
	if (opts.start !== false) await engine.start();
	const ws = () => FakeWS.instances.at(-1)!;
	return { db, server, engine, onRejected, ws };
}
const waitFor = async (fn: () => Promise<boolean> | boolean, ms = 1000) => {
	const t = Date.now();
	while (!(await fn())) {
		if (Date.now() - t > ms) throw new Error('waitFor timed out');
		await new Promise((r) => setTimeout(r, 5));
	}
};

const create = (id: string, name = 'Milch', list = 'L1'): Op => ({
	op_id: 'op-' + id,
	type: 'item.create',
	item: { id, list_id: list, name }
});

describe('optimistic writes and the outbox', () => {
	it('applies locally at once, then sends and clears the outbox', async () => {
		const { db, server, engine } = await setup();
		await engine.enqueue({ op_id: 'o1', type: 'list.create', list: { id: 'L1', name: 'Liste' } });
		await engine.enqueue(create('i1'));
		expect((await db.items.get('i1'))?.name).toBe('Milch');
		expect((await db.items.get('i1'))?.created_by).toBe(ME.id);
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(server.opsLog.flat().map((o) => o.type)).toEqual(['list.create', 'item.create']);
		engine.stop();
	});

	it('keeps the outbox while offline and delivers it, in order, once back online', async () => {
		const { db, server, engine } = await setup();
		server.online = false;
		await engine.enqueue(create('i1', 'Milch'));
		await engine.enqueue(create('i2', 'Brot'));
		await engine.enqueue({ op_id: 'c1', type: 'item.check', item_id: 'i1' });
		await new Promise((r) => setTimeout(r, 30));
		expect(await db.outbox.count()).toBe(3);
		expect(engine.current.online).toBe(false);
		expect((await db.items.get('i1'))?.status).toBe('checked'); // local state is already updated

		server.online = true;
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(server.opsLog.flat().map((o) => o.op_id)).toEqual(['op-i1', 'op-i2', 'c1']);
		engine.stop();
	});

	it('treats a 5xx as temporary and retries', async () => {
		const { db, server, engine } = await setup();
		server.status = 503;
		await engine.enqueue(create('i1'));
		await new Promise((r) => setTimeout(r, 30));
		expect(await db.outbox.count()).toBe(1);
		server.status = null;
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(server.opsLog.flat()).toHaveLength(1);
		engine.stop();
	});

	it('duplicate results count as delivered', async () => {
		const { db, server, engine } = await setup();
		server.respond = (op) => ({ op_id: op.op_id, status: 'duplicate' });
		await engine.enqueue(create('i1'));
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(await db.outbox.count()).toBe(0);
		engine.stop();
	});

	it('check then undo restores the override optimistically', async () => {
		const { db, server, engine } = await setup();
		server.online = false;
		await engine.enqueue(create('i1'));
		await engine.enqueue({
			op_id: 'ov',
			type: 'item.override',
			item_id: 'i1',
			override: { quantity: '3' }
		});
		await engine.enqueue({ op_id: 'ck', type: 'item.check', item_id: 'i1' });
		expect((await db.items.get('i1'))?.override).toBeNull();
		await engine.enqueue({ op_id: 'un', type: 'item.uncheck', item_id: 'i1' });
		const item = await db.items.get('i1');
		expect(item?.status).toBe('open');
		expect(item?.override).toEqual({ quantity: '3' });
		engine.stop();
	});
});

describe('server state vs pending changes', () => {
	it('does not let an incoming server row clobber a pending local change', async () => {
		const { db, server, engine, ws } = await setup();
		await db.items.put(serverItem('i1')); // synced earlier, open
		server.online = false; // our check stays pending
		await engine.enqueue({ op_id: 'ck', type: 'item.check', item_id: 'i1' });
		expect((await db.items.get('i1'))?.status).toBe('checked');

		ws().open();
		ws().push(emptyPayload(7, { items: [serverItem('i1', { quantity: '2', seq: 7 })] }));
		await waitFor(async () => (await db.items.get('i1'))?.quantity === '2');
		const item = await db.items.get('i1');
		expect(item?.status).toBe('checked'); // pending check re-applied on top
		expect(item?.checked_by).toBe(ME.id);
		engine.stop();
	});

	it('applies tombstones and removed lists', async () => {
		const { db, engine, ws } = await setup();
		await db.lists.bulkPut([
			{
				id: 'L1',
				name: 'a',
				icon: null,
				color: null,
				owner_id: 'x',
				created_at: '',
				updated_at: '',
				deleted_at: null,
				seq: 1
			},
			{
				id: 'L2',
				name: 'b',
				icon: null,
				color: null,
				owner_id: 'x',
				created_at: '',
				updated_at: '',
				deleted_at: null,
				seq: 1
			}
		]);
		await db.items.bulkPut([
			serverItem('i1'),
			serverItem('i2'),
			serverItem('i3', { list_id: 'L2' })
		]);
		ws().open();
		ws().push(
			emptyPayload(9, {
				items: [serverItem('i1', { deleted_at: '2026-01-02T00:00:00Z', seq: 9 })],
				removed_lists: ['L2']
			})
		);
		await waitFor(async () => (await db.items.count()) === 1);
		expect((await db.items.toArray()).map((i) => i.id)).toEqual(['i2']);
		expect((await db.lists.toArray()).map((l) => l.id)).toEqual(['L1']);
		engine.stop();
	});

	it('drops the local duplicate row when the server merges a create into an existing item', async () => {
		const { db, server, engine } = await setup();
		server.respond = (op) =>
			op.type === 'item.create'
				? { op_id: op.op_id, status: 'applied', alias: { [op.item.id]: 'server-milk' } }
				: { op_id: op.op_id, status: 'applied' };
		await engine.enqueue(create('local-milk'));
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(await db.items.get('local-milk')).toBeUndefined();
	});

	it('rewrites ops queued meanwhile so they point at the surviving item', async () => {
		const { db, server, engine } = await setup();
		server.respond = (op) =>
			op.type === 'item.create'
				? { op_id: op.op_id, status: 'applied', alias: { [op.item.id]: 'server-milk' } }
				: { op_id: op.op_id, status: 'applied' };
		// The user checks the item while the create is still in flight.
		server.duringOps = () =>
			engine.enqueue({ op_id: 'ck', type: 'item.check', item_id: 'local-milk' });
		await engine.enqueue(create('local-milk'));
		await waitFor(async () => (await db.outbox.count()) === 0);
		const second = server.opsLog[1]?.[0] as { type: string; item_id: string };
		expect(second).toMatchObject({ type: 'item.check', item_id: 'server-milk' });
		engine.stop();
	});

	it('a rejected op rolls the optimistic change back via a full resync', async () => {
		const { db, server, engine, onRejected } = await setup();
		server.syncPayload = emptyPayload(3, { items: [serverItem('i1', { name: 'Milch' })] });
		await db.items.put(serverItem('i1'));
		server.respond = (op) => ({ op_id: op.op_id, status: 'rejected', error: 'name_exists' });
		await engine.enqueue({
			op_id: 'ren',
			type: 'item.update',
			item_id: 'i1',
			fields: { name: 'Butter' }
		});
		expect((await db.items.get('i1'))?.name).toBe('Butter');
		await waitFor(async () => (await db.items.get('i1'))?.name === 'Milch');
		expect(onRejected).toHaveBeenCalledWith([expect.objectContaining({ error: 'name_exists' })]);
		expect(await db.outbox.count()).toBe(0);
		engine.stop();
	});

	it('drops a batch the server cannot parse (422) instead of jamming the queue', async () => {
		const { db, server, engine, onRejected } = await setup();
		server.status = 422;
		await engine.enqueue(create('bad'));
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(onRejected).toHaveBeenCalled();
		expect(await db.items.get('bad')).toBeUndefined(); // optimistic row undone by resync
		engine.stop();
	});
});

describe('WebSocket', () => {
	it('connects with the stored cursor and moves it forward (never back)', async () => {
		const { db, engine, ws } = await setup({ start: false });
		await db.meta.put({ key: 'cursor', value: 12 });
		await engine.start();
		await waitFor(() => FakeWS.instances.length === 1);
		expect(ws().url).toBe('ws://test/api/ws?since=12');
		ws().open();
		ws().push(emptyPayload(20));
		await waitFor(async () => (await engine.cursor()) === 20);
		ws().push(emptyPayload(15)); // out-of-order/older: cursor must not regress
		await new Promise((r) => setTimeout(r, 20));
		expect(await engine.cursor()).toBe(20);
		expect(engine.current.wsConnected).toBe(true);
		engine.stop();
	});

	it('reconnects with backoff after a drop, resuming from the cursor', async () => {
		const { db, engine, ws } = await setup();
		await waitFor(() => FakeWS.instances.length === 1);
		ws().open();
		ws().push(emptyPayload(8));
		await waitFor(async () => (await engine.cursor()) === 8);
		ws().drop();
		await waitFor(() => FakeWS.instances.length === 2);
		expect(ws().url).toBe('ws://test/api/ws?since=8');
		expect(engine.current.wsConnected).toBe(false);
		void db;
		engine.stop();
	});

	it('flushes the outbox when the socket opens', async () => {
		const { db, server, engine, ws } = await setup();
		server.online = false;
		await engine.enqueue(create('i1'));
		server.online = true;
		await waitFor(() => FakeWS.instances.length === 1);
		ws().open();
		await waitFor(async () => (await db.outbox.count()) === 0);
		expect(server.opsLog.flat().map((o) => o.op_id)).toEqual(['op-i1']);
		engine.stop();
	});

	it('stops reconnecting and asks for a login on close code 4401', async () => {
		const { engine, ws } = await setup();
		await waitFor(() => FakeWS.instances.length === 1);
		ws().drop(4401);
		await new Promise((r) => setTimeout(r, 40));
		expect(engine.current.authRequired).toBe(true);
		expect(FakeWS.instances.length).toBe(1);
		engine.stop();
	});
});

describe('accounts', () => {
	it('wipes local data when a different user signs in on this device', async () => {
		const { db, engine } = await setup({ start: false });
		await db.meta.put({ key: 'me', value: { ...ME, id: 'someone-else' } });
		await db.items.put(serverItem('i1'));
		await db.outbox.add({ op_id: 'x', op: create('i1'), created_at: '' });
		await engine.start();
		expect(await db.items.count()).toBe(0);
		expect(await db.outbox.count()).toBe(0);
		expect(engine.current.me?.id).toBe(ME.id);
		engine.stop();
	});

	it('keeps the outbox and flags authRequired on 401', async () => {
		const { db, server, engine } = await setup();
		server.fetch.mockImplementation((url: string) =>
			Promise.resolve(url.endsWith('/api/ops') ? new Response('', { status: 401 }) : json(ME))
		);
		await engine.enqueue(create('i1'));
		await waitFor(() => engine.current.authRequired);
		expect(await db.outbox.count()).toBe(1);
		engine.stop();
	});
});

describe('booting without a server', () => {
	it('starts from the cached user when /api/me hangs', async () => {
		const db = new ShoppyDB(`test-${++n}`);
		await db.meta.put({ key: 'me', value: ME });
		// accepts the request and never answers, like a dropped connection; only an abort ends it
		const hang = (_url: unknown, init?: RequestInit) =>
			new Promise<Response>((_, reject) =>
				init?.signal?.addEventListener('abort', () =>
					reject(new DOMException('timeout', 'TimeoutError'))
				)
			);
		const engine = new SyncEngine({
			db,
			fetch: hang,
			wsFactory: (url) => new FakeWS(url),
			wsBase: () => 'ws://test',
			retryMs: { min: 5, max: 20 },
			bootTimeoutMs: 50
		});
		const t = Date.now();
		await engine.start();
		expect(Date.now() - t).toBeLessThan(1000);
		expect(engine.current.me?.id).toBe(ME.id);
		expect(engine.current.online).toBe(false);
		expect(engine.current.authRequired).toBe(false);
		engine.stop();
	});

	it('a send the network swallows times out and is retried, so the outbox cannot get stuck', async () => {
		const db = new ShoppyDB(`test-${++n}`);
		const server = new FakeServer();
		let swallow = 1;
		const flaky = (url: string, init?: RequestInit) =>
			url.endsWith('/api/ops') && swallow-- > 0
				? new Promise<Response>((_, reject) =>
						init?.signal?.addEventListener('abort', () =>
							reject(new DOMException('timeout', 'TimeoutError'))
						)
					)
				: server.fetch(url, init);
		const engine = new SyncEngine({
			db,
			fetch: flaky as typeof fetch,
			wsFactory: (url) => new FakeWS(url),
			wsBase: () => 'ws://test',
			retryMs: { min: 5, max: 20 },
			requestTimeoutMs: 50
		});
		await engine.start();
		await engine.enqueue(create('i1'));
		await waitFor(async () => (await db.outbox.count()) === 0, 3000);
		expect(server.opsLog.flat().map((o) => o.op_id)).toEqual(['op-i1']);
		engine.stop();
	});
});
