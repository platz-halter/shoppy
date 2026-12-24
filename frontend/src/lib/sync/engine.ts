/**
 * Local-first sync engine (docs/PLAN.md section 4).
 *
 *  - UI reads only from Dexie. Every action is applied optimistically and queued in the outbox.
 *  - The outbox is flushed to POST /api/ops (idempotent on op_id), in order, in batches.
 *  - WS /api/ws?since=<cursor> delivers the catch-up as its first message, then live changes.
 *    `seq` is global, so cursor gaps are normal and never trigger anything.
 *  - After every server payload the still-pending outbox ops are re-applied on top.
 */
import { writable, type Readable } from 'svelte/store';
import { liveQuery } from 'dexie';
import type { ShoppyDB } from '../db/schema';
import type { Me, Op, OpResult, SyncPayload } from '../db/types';
import { applyOpLocally, purgeList } from './local';

export interface WebSocketLike {
	onopen: ((ev: unknown) => void) | null;
	onmessage: ((ev: { data: string }) => void) | null;
	onclose: ((ev: { code: number }) => void) | null;
	onerror: ((ev: unknown) => void) | null;
	close(code?: number): void;
}

export interface SyncState {
	me: Me | null;
	online: boolean;
	wsConnected: boolean;
	pending: number;
	/** Session missing/expired: the outbox is kept and flushed after the user logs in again. */
	authRequired: boolean;
	/** True once local data reflects at least one sync with the server (or an earlier session's). */
	synced: boolean;
}

export interface Rejection {
	op: Op;
	error: string;
}

export interface EngineOptions {
	db: ShoppyDB;
	fetch?: typeof fetch;
	/** Base for HTTP calls, e.g. '' (same origin) */
	baseUrl?: string;
	wsFactory?: (url: string) => WebSocketLike;
	/** e.g. 'wss://host'. Defaults to the page origin. */
	wsBase?: () => string;
	onRejected?: (rejections: Rejection[]) => void;
	retryMs?: { min: number; max: number };
	/** Close and reconnect when the server has been silent this long (pings come every 25 s). */
	watchdogMs?: number;
	/** How long start() waits for /api/me before booting from the cached user (a hanging server must not freeze the app). */
	bootTimeoutMs?: number;
	/**
	 * Upper bound for every other request. Without one, a request the network swallows keeps the
	 * flush "in progress" forever, so nothing is sent again until the page is reloaded.
	 */
	requestTimeoutMs?: number;
}

const BATCH = 50;

export class SyncEngine {
	readonly db: ShoppyDB;
	private readonly state = writable<SyncState>({
		me: null,
		online: true,
		wsConnected: false,
		pending: 0,
		authRequired: false,
		synced: false
	});
	readonly store: Readable<SyncState> = { subscribe: this.state.subscribe };
	private snapshot!: SyncState;

	private fetchFn: typeof fetch;
	private base: string;
	private wsFactory: (url: string) => WebSocketLike;
	private wsBase: () => string;
	private onRejected?: (r: Rejection[]) => void;
	private retry: { min: number; max: number };
	private watchdogMs: number;
	private bootTimeoutMs: number;
	private requestTimeoutMs: number;

	private ws: WebSocketLike | null = null;
	private wsEverOpened = false;
	private lastMessageAt = 0;
	private backoff: number;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
	private flushRetryTimer: ReturnType<typeof setTimeout> | null = null;
	private watchdog: ReturnType<typeof setInterval> | null = null;
	private flushing: Promise<void> | null = null;
	private flushAgain = false;
	private resyncPending = false;
	private applyChain: Promise<void> = Promise.resolve();
	private unsubPending: { unsubscribe(): void } | null = null;
	private stopped = true;
	private cleanups: (() => void)[] = [];

	constructor(opts: EngineOptions) {
		this.db = opts.db;
		this.fetchFn = opts.fetch ?? ((...a) => fetch(...a));
		this.base = opts.baseUrl ?? '';
		this.wsFactory = opts.wsFactory ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
		this.wsBase =
			opts.wsBase ?? (() => `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`);
		this.onRejected = opts.onRejected;
		this.retry = opts.retryMs ?? { min: 1000, max: 30000 };
		this.backoff = this.retry.min;
		this.watchdogMs = opts.watchdogMs ?? 60000;
		this.bootTimeoutMs = opts.bootTimeoutMs ?? 5000;
		this.requestTimeoutMs = opts.requestTimeoutMs ?? 20000;
		this.state.subscribe((s) => (this.snapshot = s));
	}

	get current(): SyncState {
		return this.snapshot;
	}

	/** fetch with a deadline: a hanging request turns into an ordinary network error. */
	private req(path: string, init: RequestInit = {}, ms = this.requestTimeoutMs): Promise<Response> {
		return this.fetchFn(`${this.base}${path}`, {
			credentials: 'same-origin',
			...init,
			signal: AbortSignal.timeout(ms)
		});
	}

	private patch(p: Partial<SyncState>) {
		this.state.update((s) => ({ ...s, ...p }));
	}

	// ---------- lifecycle ----------

	async start(): Promise<void> {
		this.stopped = false;
		await this.loadMe();
		if ((await this.cursor()) > 0) this.patch({ synced: true });
		this.unsubPending = liveQuery(() => this.db.outbox.count()).subscribe((n) =>
			this.patch({ pending: n })
		);
		if (typeof window !== 'undefined') {
			const wake = () => {
				if (this.stopped) return;
				this.patch({ online: true });
				void this.flush();
				if (!this.ws) this.connect(true);
			};
			const onVisible = () => document.visibilityState === 'visible' && wake();
			const onOffline = () => this.patch({ online: false });
			window.addEventListener('online', wake);
			window.addEventListener('offline', onOffline);
			document.addEventListener('visibilitychange', onVisible);
			this.cleanups.push(
				() => window.removeEventListener('online', wake),
				() => window.removeEventListener('offline', onOffline),
				() => document.removeEventListener('visibilitychange', onVisible)
			);
		}
		this.watchdog = setInterval(
			() => {
				if (this.ws && Date.now() - this.lastMessageAt > this.watchdogMs) this.ws.close();
			},
			Math.min(10000, this.watchdogMs)
		);
		void this.flush();
		this.connect(true);
	}

	stop(): void {
		this.stopped = true;
		if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
		if (this.flushRetryTimer) clearTimeout(this.flushRetryTimer);
		if (this.watchdog) clearInterval(this.watchdog);
		this.unsubPending?.unsubscribe();
		this.cleanups.splice(0).forEach((c) => c());
		const ws = this.ws;
		this.ws = null;
		if (ws) {
			ws.onclose = null;
			ws.close();
		}
		this.patch({ wsConnected: false });
	}

	/** Called after the user logs in again: resume everything. */
	async resume(): Promise<void> {
		this.patch({ authRequired: false });
		await this.loadMe();
		void this.flush();
		if (!this.ws) this.connect(true);
	}

	private async loadMe(): Promise<void> {
		try {
			// A server that accepts the connection but never answers (firewall, proxy trouble) would
			// otherwise keep the app on "Loading…" forever; after the timeout we boot from the cache.
			const r = await this.req('/api/me', {}, this.bootTimeoutMs);
			if (r.status === 401) {
				const cached = (await this.db.meta.get('me'))?.value as Me | undefined;
				this.patch({ authRequired: true, me: cached ?? null });
				return;
			}
			const me = (await r.json()) as Me;
			const cached = (await this.db.meta.get('me'))?.value as Me | undefined;
			if (cached && cached.id !== me.id) await this.wipe(); // a different user on this device
			await this.db.meta.put({ key: 'me', value: me });
			await this.db.users.put(me);
			this.patch({ me, online: true, authRequired: false });
		} catch {
			const cached = (await this.db.meta.get('me'))?.value as Me | undefined;
			this.patch({ me: cached ?? null, online: false });
		}
	}

	/** Sign out: end the server session, stop syncing and forget local data (the device may be shared). */
	async signOut(): Promise<void> {
		try {
			await this.req('/api/auth/logout', {
				method: 'POST',
				headers: { 'X-Shoppy': '1' }
			});
		} catch {
			/* offline: the cookie stays until the next online sign-out; local data is wiped anyway */
		}
		this.stop();
		await this.wipe();
		if (typeof caches !== 'undefined') await caches.delete('images-v1').catch(() => false); // private photos
		this.patch({ me: null, pending: 0, synced: false, wsConnected: false, authRequired: true });
	}

	/** Forget everything local (user switch). */
	async wipe(): Promise<void> {
		await this.db.transaction(
			'rw',
			[...this.db.synced, this.db.outbox, this.db.meta, this.db.pending_uploads],
			async () => {
				await Promise.all(this.db.synced.map((t) => t.clear()));
				await this.db.pending_uploads.clear();
				await this.db.outbox.clear();
				await this.db.meta.clear();
			}
		);
	}

	// ---------- user actions ----------

	/** Apply optimistically, queue, and try to send. Resolves once the change is durable locally. */
	async enqueue(op: Op): Promise<void> {
		const meId = this.snapshot.me?.id;
		if (!meId) throw new Error('Not signed in');
		await this.db.transaction('rw', [...this.db.synced, this.db.outbox], async () => {
			await applyOpLocally(this.db, op, meId);
			await this.db.outbox.add({ op_id: op.op_id, op, created_at: new Date().toISOString() });
		});
		void this.flush();
	}

	// ---------- outbox flush ----------

	flush(): Promise<void> {
		if (this.flushing) {
			this.flushAgain = true;
			return this.flushing;
		}
		this.flushing = this.doFlush().finally(() => {
			this.flushing = null;
			if (this.flushAgain) {
				this.flushAgain = false;
				void this.flush();
			}
		});
		return this.flushing;
	}

	private scheduleFlushRetry() {
		if (this.stopped || this.flushRetryTimer) return;
		this.flushRetryTimer = setTimeout(() => {
			this.flushRetryTimer = null;
			void this.flush();
		}, this.backoff);
		this.backoff = Math.min(this.backoff * 2, this.retry.max);
	}

	private async doFlush(): Promise<void> {
		if (this.snapshot.authRequired) return;
		if (this.resyncPending && !(await this.fullResync())) return;
		for (;;) {
			const batch = await this.db.outbox.orderBy('id').limit(BATCH).toArray();
			if (batch.length === 0) {
				if (!this.ws) await this.pull().catch(() => {});
				return;
			}
			let res: Response;
			try {
				res = await this.req('/api/ops', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json', 'X-Shoppy': '1' },
					body: JSON.stringify({ ops: batch.map((b) => b.op) })
				});
			} catch {
				this.patch({ online: false });
				this.scheduleFlushRetry();
				return;
			}
			if (res.status === 401) {
				this.patch({ authRequired: true });
				return;
			}
			if (res.status === 422 || res.status === 403) {
				// The server will never accept this batch. Drop it so the queue cannot jam, then
				// re-mirror the server state to undo the optimistic effects.
				console.error('shoppy: dropping unacceptable ops', res.status, await res.text());
				await this.db.outbox.bulkDelete(batch.map((b) => b.id!));
				this.onRejected?.(batch.map((b) => ({ op: b.op, error: `http_${res.status}` })));
				this.resyncPending = true;
				if (!(await this.fullResync())) return;
				continue;
			}
			if (!res.ok) {
				this.patch({ online: false });
				this.scheduleFlushRetry();
				return;
			}
			this.patch({ online: true });
			this.backoff = this.retry.min;
			const body = (await res.json()) as { results: OpResult[] };
			const rejected = await this.settle(batch, body.results);
			if (rejected.length) {
				this.onRejected?.(rejected);
				this.resyncPending = true;
				if (!(await this.fullResync())) return;
			}
		}
	}

	/** Remove acknowledged ops from the outbox; rewrite ids for server-side aliases. */
	private async settle(
		batch: { id?: number; op: Op }[],
		results: OpResult[]
	): Promise<Rejection[]> {
		const byId = new Map(results.map((r) => [r.op_id, r]));
		const rejected: Rejection[] = [];
		await this.db.transaction('rw', [...this.db.synced, this.db.outbox], async () => {
			for (const entry of batch) {
				const r = byId.get(entry.op.op_id);
				if (!r) continue; // not processed (should not happen): leave it queued
				await this.db.outbox.delete(entry.id!);
				if (r.status === 'rejected') rejected.push({ op: entry.op, error: r.error ?? 'rejected' });
				for (const [clientId, serverId] of Object.entries(r.alias ?? {})) {
					await this.rewriteId(clientId, serverId);
				}
			}
		});
		return rejected;
	}

	/** The server merged our new item into an existing one: point everything at the survivor. */
	private async rewriteId(clientId: string, serverId: string): Promise<void> {
		await this.db.items.delete(clientId);
		await this.db.outbox.toCollection().modify((e) => {
			const op = e.op as Op & { item_id?: string };
			if (op.item_id === clientId) op.item_id = serverId;
		});
	}

	// ---------- receiving ----------

	/** HTTP fallback / catch-up: GET /api/sync?since=cursor. */
	async pull(): Promise<void> {
		if (this.snapshot.authRequired) return;
		const since = await this.cursor();
		const r = await this.req(`/api/sync?since=${since}`);
		if (r.status === 401) return void this.patch({ authRequired: true });
		if (!r.ok) throw new Error(`sync failed: ${r.status}`);
		await this.applyPayload((await r.json()) as SyncPayload);
	}

	/** Replace the whole local mirror with the server's current state (after a rejected op). */
	async fullResync(): Promise<boolean> {
		try {
			const r = await this.req('/api/sync?since=0');
			if (r.status === 401) {
				this.patch({ authRequired: true });
				return false;
			}
			if (!r.ok) throw new Error(String(r.status));
			const payload = (await r.json()) as SyncPayload;
			await this.applyPayload(payload, { replace: true });
			this.resyncPending = false;
			return true;
		} catch {
			this.patch({ online: false });
			this.scheduleFlushRetry();
			return false;
		}
	}

	async cursor(): Promise<number> {
		return ((await this.db.meta.get('cursor'))?.value as number | undefined) ?? 0;
	}

	/** Serialised so two payloads can never interleave. */
	applyPayload(p: SyncPayload, opts: { replace?: boolean } = {}): Promise<void> {
		const run = () => this.applyPayloadNow(p, opts);
		this.applyChain = this.applyChain.then(run, run);
		return this.applyChain;
	}

	private async applyPayloadNow(p: SyncPayload, { replace }: { replace?: boolean }): Promise<void> {
		const db = this.db;
		const meId = this.snapshot.me?.id;
		await db.transaction('rw', [...db.synced, db.outbox, db.meta], async () => {
			if (replace) await Promise.all(db.synced.map((t) => t.clear()));
			for (const id of p.removed_lists ?? []) await purgeList(db, id);

			for (const l of p.lists) {
				if (l.deleted_at) await purgeList(db, l.id);
				else await db.lists.put(l);
			}
			for (const m of p.members) {
				if (m.deleted_at) await db.members.delete([m.list_id, m.user_id]);
				else await db.members.put(m);
			}
			for (const c of p.categories) {
				if (c.deleted_at) await db.categories.delete(c.id);
				else await db.categories.put(c);
			}
			for (const s of p.stores) {
				if (s.deleted_at) await db.stores.delete(s.id);
				else await db.stores.put(s);
			}
			for (const i of p.items) {
				if (i.deleted_at) await db.items.delete(i.id);
				else await db.items.put(i);
			}
			for (const im of p.images) {
				if (im.deleted_at) await db.images.delete(im.id);
				else await db.images.put(im);
			}
			await db.users.bulkPut(p.users);
			await db.name_memory.bulkPut(p.name_memory);

			const cursor = Math.max(((await db.meta.get('cursor'))?.value as number) ?? 0, p.seq);
			await db.meta.put({ key: 'cursor', value: replace ? p.seq : cursor });

			// Re-apply our not-yet-acknowledged changes on top of the fresh server state.
			if (meId) {
				for (const e of await db.outbox.orderBy('id').toArray()) {
					await applyOpLocally(db, e.op, meId);
				}
			}
		});
		this.patch({ synced: true });
	}

	// ---------- WebSocket ----------

	private connect(immediate = false): void {
		if (this.stopped || this.ws || this.snapshot.authRequired) return;
		if (this.reconnectTimer) {
			clearTimeout(this.reconnectTimer);
			this.reconnectTimer = null;
		}
		const open = async () => {
			if (this.stopped || this.ws) return;
			const since = await this.cursor();
			let ws: WebSocketLike;
			try {
				ws = this.wsFactory(`${this.wsBase()}/api/ws?since=${since}`);
			} catch {
				this.scheduleReconnect();
				return;
			}
			this.ws = ws;
			ws.onopen = () => {
				this.wsEverOpened = true;
				this.lastMessageAt = Date.now();
				this.backoff = this.retry.min;
				this.patch({ wsConnected: true, online: true });
				void this.flush();
			};
			ws.onmessage = (ev) => {
				this.lastMessageAt = Date.now();
				const msg = JSON.parse(ev.data) as { type: string } & SyncPayload;
				if (msg.type === 'changes') void this.applyPayload(msg);
			};
			ws.onclose = (ev) => {
				if (this.ws === ws) this.ws = null;
				this.patch({ wsConnected: false });
				if (ev.code === 4401) {
					this.patch({ authRequired: true });
					return;
				}
				// While the socket is down, still try to catch up over plain HTTP.
				void this.pull().catch(() => {});
				this.scheduleReconnect();
			};
			ws.onerror = () => {};
		};
		if (immediate) void open();
		else this.scheduleReconnect();
	}

	private scheduleReconnect(): void {
		if (this.stopped || this.reconnectTimer) return;
		this.reconnectTimer = setTimeout(() => {
			this.reconnectTimer = null;
			this.connect(true);
		}, this.backoff);
		this.backoff = Math.min(this.backoff * 2, this.retry.max);
	}
}
