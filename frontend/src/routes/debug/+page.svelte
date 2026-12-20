<script lang="ts">
	// Developer tool for exercising the sync engine (phase 2). Intentionally plain English, not
	// translated; the real UI replaces it in phase 3.
	import { onMount } from 'svelte';
	import { db, engine } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { uuid } from '#lib/util.js';

	const sync = engine.store;
	let selected = $state<string | null>(null);
	let newList = $state('');
	let newItem = $state('');
	let devUsers = $state<{ username: string; display_name: string }[]>([]);

	const lists = live(
		() => null,
		async () => (await db.lists.toArray()).sort((a, b) => a.name.localeCompare(b.name)),
		[]
	);
	const items = live(
		() => selected,
		(id) => (id ? db.items.where('list_id').equals(id).sortBy('name') : []),
		[]
	);
	const users = live(
		() => null,
		() => db.users.toArray(),
		[]
	);
	const userName = (id: string | null) =>
		users.current.find((u) => u.id === id)?.display_name ?? '?';

	onMount(() => {
		void engine.start();
		fetch('/api/auth/dev-users')
			.then((r) => (r.ok ? (r.json() as Promise<typeof devUsers>) : []))
			.then((u) => (devUsers = u))
			.catch(() => {});
		return () => engine.stop();
	});

	$effect(() => {
		if (!selected && lists.current.length) selected = lists.current[0].id;
	});

	async function addList(e: Event) {
		e.preventDefault();
		const name = newList.trim();
		if (!name) return;
		newList = '';
		const id = uuid();
		await engine.enqueue({ op_id: uuid(), type: 'list.create', list: { id, name } });
		selected = id;
	}

	async function addItem(e: Event) {
		e.preventDefault();
		const name = newItem.trim();
		if (!selected || !name) return;
		newItem = ''; // clear first: the next entry may start before the enqueue below resolves
		await engine.enqueue({
			op_id: uuid(),
			type: 'item.create',
			item: { id: uuid(), list_id: selected, name }
		});
	}

	const toggle = (id: string, checked: boolean) =>
		engine.enqueue({ op_id: uuid(), type: checked ? 'item.readd' : 'item.check', item_id: id });
	const remove = (id: string) =>
		engine.enqueue({ op_id: uuid(), type: 'item.delete', item_id: id });
</script>

<main class="mx-auto max-w-xl space-y-4 p-4">
	<h1 class="text-2xl font-bold">sync debug</h1>

	<p data-testid="status" class="font-mono text-sm">
		me={$sync.me?.username ?? '-'} · online={$sync.online} · ws={$sync.wsConnected
			? 'connected'
			: 'down'} · pending={$sync.pending}
	</p>

	{#if $sync.authRequired || !$sync.me}
		<section class="rounded border p-3">
			<p class="mb-2">Sign in (dev mode):</p>
			{#each devUsers as u (u.username)}
				<button
					class="mr-2 rounded bg-purple-600 px-3 py-1 text-white"
					data-testid={`login-${u.username}`}
					onclick={() => location.assign(`/api/auth/dev-login?user=${u.username}&next=/debug`)}
				>
					{u.display_name}
				</button>
			{/each}
		</section>
	{:else}
		<form onsubmit={addList} class="flex gap-2">
			<input
				class="flex-1 rounded border p-2"
				placeholder="new list"
				bind:value={newList}
				data-testid="new-list"
			/>
			<button class="rounded bg-purple-600 px-3 text-white">add list</button>
		</form>

		<div class="flex flex-wrap gap-2" data-testid="lists">
			{#each lists.current as l (l.id)}
				<button
					class="rounded border px-3 py-1 {selected === l.id ? 'bg-purple-600 text-white' : ''}"
					onclick={() => (selected = l.id)}
				>
					{l.name}
				</button>
			{/each}
		</div>

		{#if selected}
			<form onsubmit={addItem} class="flex gap-2">
				<input
					class="flex-1 rounded border p-2"
					placeholder="we need…"
					bind:value={newItem}
					data-testid="new-item"
				/>
				<button class="rounded bg-purple-600 px-3 text-white">add</button>
			</form>

			<ul data-testid="items" class="divide-y">
				{#each items.current as it (it.id)}
					<li class="flex items-center gap-3 py-2" data-testid="item" data-status={it.status}>
						<button
							class="size-6 rounded border"
							aria-label={it.status === 'open' ? 'check' : 're-add'}
							onclick={() => toggle(it.id, it.status === 'checked')}
						>
							{it.status === 'checked' ? '✓' : ''}
						</button>
						<span class="flex-1 text-lg {it.status === 'checked' ? 'line-through opacity-60' : ''}">
							{it.name}
						</span>
						<span class="text-xs opacity-70">
							by {userName(it.added_by)}{it.checked_by
								? `, checked by ${userName(it.checked_by)}`
								: ''}
						</span>
						<button class="text-red-600" aria-label="delete" onclick={() => remove(it.id)}>
							×
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</main>
