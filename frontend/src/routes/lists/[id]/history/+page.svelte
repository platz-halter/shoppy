<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { api, type HistoryEvent, type PublicUser } from '#lib/api.js';
	import { ArrowLeft } from '@lucide/svelte';

	const listId = $derived(page.params.id ?? '');
	const list = live(
		() => listId,
		async (id) => (await db.lists.get(id)) ?? null,
		null
	);

	let events = $state<HistoryEvent[]>([]);
	let people = $state<Record<string, PublicUser>>({});
	let more = $state(false);
	let status = $state<'loading' | 'ok' | 'error'>('loading');

	async function load(before?: string) {
		try {
			const q = before ? `&before=${before}` : '';
			const r = await api<{ events: HistoryEvent[]; users: PublicUser[]; more: boolean }>(
				'GET',
				`/api/lists/${listId}/events?limit=50${q}`
			);
			events = [...events, ...r.events];
			for (const u of r.users) people[u.id] = u;
			more = r.more;
			status = 'ok';
		} catch {
			status = 'error';
		}
	}
	onMount(() => void load());

	const name = (id: string) => people[id]?.display_name ?? '?';
	function text(e: HistoryEvent): string {
		const a = {
			who: name(e.user_id),
			item: `„${e.item_name ?? (e.payload?.name as string | undefined) ?? '?'}“`,
			target: name((e.payload?.user_id as string | undefined) ?? '')
		};
		switch (e.type) {
			case 'added':
				return m.ev_added(a);
			case 'readded':
				return m.ev_readded(a);
			case 'checked':
				return m.ev_checked(a);
			case 'unchecked':
				return m.ev_unchecked(a);
			case 'edited':
				return m.ev_edited(a);
			case 'override_set':
				return m.ev_override_set(a);
			case 'override_cleared':
				return m.ev_override_cleared(a);
			case 'deleted':
				return m.ev_deleted(a);
			case 'member_joined':
				return m.ev_member_joined(a);
			case 'member_left':
				return m.ev_member_left(a);
			case 'member_removed':
				return m.ev_member_removed(a);
			case 'member_role':
				return m.ev_member_role(a);
			case 'list_created':
				return m.ev_list_created(a);
			case 'list_edited':
				return m.ev_list_edited(a);
			default:
				return m.ev_other({ who: a.who, type: e.type });
		}
	}
	function dayLabel(iso: string): string {
		const d = new Date(iso);
		const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
		const diff = Math.round((start(new Date()) - start(d)) / 86400000);
		if (diff === 0) return m.today();
		if (diff === 1) return m.yesterday();
		return d.toLocaleDateString(getLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
	}
	const time = (iso: string) =>
		new Date(iso).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });

	// Consecutive events of the same day share a heading.
	const rows = $derived(
		events.map((e, i) => {
			const day = dayLabel(e.created_at);
			return { e, day, head: i === 0 || dayLabel(events[i - 1].created_at) !== day };
		})
	);
</script>

<header
	class="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-surface px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
>
	<a
		class="grid size-11 place-items-center rounded-lg"
		href={resolve('/lists/[id]', { id: listId })}
		aria-label={m.close()}
		data-testid="history-back"
	>
		<ArrowLeft size={24} />
	</a>
	<h1 class="min-w-0 flex-1 truncate px-2 text-xl font-bold" data-testid="history-title">
		{m.history()}{list.current ? ` · ${list.current.name}` : ''}
	</h1>
</header>

<main class="mx-auto w-full max-w-[720px] px-4 pb-10">
	{#if status === 'loading'}
		<p class="py-6 text-muted" role="status">{m.loading()}</p>
	{:else if status === 'error'}
		<p class="py-6" role="alert">{m.share_needs_online()}</p>
	{:else if events.length === 0}
		<p class="py-6 text-muted">{m.history_empty()}</p>
	{:else}
		<ul data-testid="history-list">
			{#each rows as r (r.e.id)}
				{#if r.head}
					<li
						class="pt-5 pb-1 text-sm font-semibold tracking-wide text-muted uppercase"
						aria-hidden="true"
					>
						{r.day}
					</li>
				{/if}
				<li class="flex gap-3 border-b border-line py-2.5" data-testid="history-event">
					<span class="w-12 shrink-0 text-sm text-muted tabular-nums">{time(r.e.created_at)}</span>
					<span>{text(r.e)}</span>
				</li>
			{/each}
		</ul>
		{#if more}
			<button
				class="mt-4 min-h-11 rounded-lg border border-line px-4"
				onclick={() => load(events[events.length - 1].id)}
			>
				{m.history_more()}
			</button>
		{/if}
	{/if}
</main>
