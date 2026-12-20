<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { m } from '#lib/paraglide/messages.js';
	import { db, engine } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { createList } from '#lib/actions.js';

	const sync = engine.store;
	// null = still loading. Before the first sync there is nothing to decide yet, and the query
	// re-runs when `synced` flips so the "no list yet" form can never flash while data is arriving.
	const lists = live<boolean, { id: string; name: string }[] | null>(
		() => $sync.synced,
		async (synced) =>
			synced ? (await db.lists.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'de')) : null,
		null
	);
	let name = $state('');

	// Open the list used last, else the first one.
	$effect(() => {
		const all = lists.current;
		if (!$sync.synced || !all || all.length === 0) return;
		const last = localStorage.getItem('shoppy.lastList');
		const target = all.find((l) => l.id === last) ?? all[0];
		void goto(resolve('/lists/[id]', { id: target.id }), { replaceState: true });
	});

	async function create(e: Event) {
		e.preventDefault();
		const n = name.trim();
		if (!n) return;
		name = '';
		const id = await createList(n);
		await goto(resolve('/lists/[id]', { id }));
	}
</script>

{#if !$sync.synced || lists.current === null}
	<p class="p-6 text-muted" role="status">{m.loading()}</p>
{:else if lists.current.length === 0}
	<main class="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 p-6">
		<h1 class="text-2xl font-bold">{m.list_empty_title()}</h1>
		<p class="text-muted">{m.list_empty_hint()}</p>
		<form onsubmit={create} class="flex gap-2">
			<label class="sr-only" for="firstlist">{m.list_new()}</label>
			<input
				id="firstlist"
				bind:value={name}
				placeholder={m.list_name_placeholder()}
				class="min-w-0 flex-1 rounded-xl border border-line bg-surface px-4 py-3 text-lg"
				data-testid="firstlist"
			/>
			<button
				class="rounded-xl bg-accent px-5 font-semibold text-accent-fg"
				data-testid="firstlist-submit"
			>
				{m.list_create()}
			</button>
		</form>
	</main>
{/if}
