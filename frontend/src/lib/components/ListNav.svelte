<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { createList } from '#lib/actions.js';
	import { navOpen } from '#lib/ui.js';
	import { ListPlus, Settings } from '@lucide/svelte';

	const uid = $props.id(); // the sidebar and the drawer both render this component

	const rows = live(
		() => null,
		async () => {
			const [lists, items] = await Promise.all([db.lists.toArray(), db.items.toArray()]);
			const open: Record<string, number> = {};
			for (const i of items) if (i.status === 'open') open[i.list_id] = (open[i.list_id] ?? 0) + 1;
			return lists
				.sort((a, b) => a.name.localeCompare(b.name, 'de'))
				.map((l) => ({ list: l, open: open[l.id] ?? 0 }));
		},
		[]
	);

	let name = $state('');
	async function add(e: Event) {
		e.preventDefault();
		const n = name.trim();
		if (!n) return;
		name = '';
		const id = await createList(n);
		navOpen.set(false);
		await goto(resolve('/lists/[id]', { id }));
	}
</script>

<nav aria-label={m.lists_title()} class="flex h-full flex-col pb-[env(safe-area-inset-bottom)]">
	<h2 class="px-4 pt-4 pb-2 text-sm font-semibold tracking-wide text-muted uppercase">
		{m.lists_title()}
	</h2>
	<ul class="flex-1 overflow-y-auto">
		{#each rows.current as { list, open } (list.id)}
			<li>
				<a
					href={resolve('/lists/[id]', { id: list.id })}
					onclick={() => navOpen.set(false)}
					aria-current={page.params.id === list.id ? 'page' : undefined}
					class="flex min-h-12 items-center justify-between gap-2 px-4 text-lg {page.params.id ===
					list.id
						? 'bg-surface-2 font-semibold'
						: ''}"
					data-testid="list-link"
				>
					<span class="truncate">{list.name}</span>
					{#if open}
						<span
							class="rounded-full bg-accent px-2 py-0.5 text-sm text-accent-fg"
							aria-label={m.open_items({ count: open })}
						>
							{open}
						</span>
					{/if}
				</a>
			</li>
		{/each}
	</ul>
	<form onsubmit={add} class="flex gap-2 border-t border-line p-3">
		<label class="sr-only" for={`${uid}-newlist`}>{m.list_new()}</label>
		<input
			id={`${uid}-newlist`}
			bind:value={name}
			placeholder={m.list_name_placeholder()}
			class="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2.5"
			data-testid="newlist"
		/>
		<button
			class="grid size-11 place-items-center rounded-lg bg-accent text-accent-fg"
			aria-label={m.list_create()}
			data-testid="newlist-submit"
		>
			<ListPlus size={22} />
		</button>
	</form>
	<a
		href={resolve('/settings')}
		onclick={() => navOpen.set(false)}
		aria-current={page.url.pathname === '/settings' ? 'page' : undefined}
		class="flex min-h-12 items-center gap-3 border-t border-line px-4 text-lg hover:bg-surface-2"
		data-testid="nav-settings"
	>
		<Settings size={20} />
		{m.settings_open()}
	</a>
</nav>
