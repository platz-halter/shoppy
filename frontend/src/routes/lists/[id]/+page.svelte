<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { m } from '#lib/paraglide/messages.js';
	import { db, engine } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { checkItem, deleteList, readdItem, renameList } from '#lib/actions.js';
	import { categoryLabel } from '#lib/categories.js';
	import { effective, groupOpen, recentlyChecked } from '#lib/grouping.js';
	import { navOpen } from '#lib/ui.js';
	import type { ItemRow as ItemModel, ListRow } from '#lib/db/types.js';
	import CategoryCircle from '#lib/components/CategoryCircle.svelte';
	import ItemRow from '#lib/components/ItemRow.svelte';
	import { closeLayer, openLayer } from '#lib/layers.js';
	import ItemSheet from '#lib/components/ItemSheet.svelte';
	import QuickAdd from '#lib/components/QuickAdd.svelte';
	import StatusPill from '#lib/components/StatusPill.svelte';
	import StoreBadge from '#lib/components/StoreBadge.svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import InstallBanner from '#lib/components/InstallBanner.svelte';
	import { EllipsisVertical, Menu, ShoppingBasket, UserPlus } from '@lucide/svelte';

	const sync = engine.store;
	const listId = $derived(page.params.id ?? '');

	const list = live<string, ListRow | null | 'loading'>(
		() => listId,
		async (id) => (await db.lists.get(id)) ?? null,
		'loading'
	);
	const items = live(
		() => listId,
		(id) => db.items.where('list_id').equals(id).toArray(),
		[]
	);
	const categories = live(
		() => listId,
		(id) => db.categories.filter((c) => c.list_id === null || c.list_id === id).toArray(),
		[]
	);
	const stores = live(
		() => listId,
		(id) => db.stores.filter((s) => s.list_id === null || s.list_id === id).toArray(),
		[]
	);
	const users = live(
		() => null,
		() => db.users.toArray(),
		[]
	);
	// Newest live photo per item (the item's avatar).
	const photoOf = live(
		() => listId,
		async (id) => {
			const out: Record<string, string> = {};
			const rows = await db.images.where('list_id').equals(id).toArray();
			for (const i of rows
				.filter((x) => !x.deleted_at)
				.sort((a, b) => a.created_at.localeCompare(b.created_at)))
				out[i.item_id] = i.id;
			return out;
		},
		{}
	);
	const memberCount = live(
		() => listId,
		async (id) =>
			(await db.members.where('list_id').equals(id).toArray()).filter((x) => !x.deleted_at).length,
		0
	);

	let storeFilter = $state<string | null>(null);
	// Sheet and dialog are history entries (see layers.ts), so Back closes them.
	const sheetId = $derived(page.state.sheet ?? null);
	const sharing = $derived(page.state.share === true);
	let checkedLimit = $state(30);
	let menu = $state<'closed' | 'open' | 'rename' | 'delete'>('closed');
	let renameValue = $state('');
	let quickInput = $state<HTMLInputElement>();

	// A different list: reset view state and remember it for next time.
	$effect(() => {
		void listId;
		storeFilter = null;
		checkedLimit = 30;
		menu = 'closed';
		if (listId) localStorage.setItem('shoppy.lastList', listId);
	});

	const userMap = $derived(new Map(users.current.map((u) => [u.id, u])));
	const storeMap = $derived(new Map(stores.current.map((s) => [s.id, s])));
	const categoryMap = $derived(new Map(categories.current.map((c) => [c.id, c])));
	const groups = $derived(groupOpen(items.current, categories.current, storeFilter));
	const storeOf = (item: ItemModel) => {
		const sid = effective(item).store_id;
		return sid ? (storeMap.get(sid) ?? null) : null;
	};
	const recent = $derived(recentlyChecked(items.current));
	const openCount = $derived(
		items.current.filter((i) => i.status === 'open' && !i.deleted_at).length
	);

	// Filter chips: only stores that open items actually use.
	const storesInUse = $derived(
		stores.current
			.filter((s) =>
				items.current.some(
					(i) => i.status === 'open' && !i.deleted_at && effective(i).store_id === s.id
				)
			)
			.sort((a, b) => a.sort_order - b.sort_order)
	);
	$effect(() => {
		if (storeFilter && !storesInUse.some((s) => s.id === storeFilter)) storeFilter = null;
	});

	async function rename(e: Event) {
		e.preventDefault();
		const name = renameValue.trim();
		if (name) await renameList(listId, name);
		menu = 'closed';
	}
	async function remove() {
		menu = 'closed';
		await deleteList(listId);
		await goto(resolve('/'), { replaceState: true });
	}

	function onkeydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		const typing = t && (t.matches('input, textarea, select') || t.isContentEditable);
		if (
			!typing &&
			!sheetId &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.altKey &&
			(e.key === '/' || e.key === 'n')
		) {
			e.preventDefault();
			quickInput?.focus();
		}
	}
</script>

<svelte:window {onkeydown} />

{#if list.current === 'loading' || (list.current === null && !$sync.synced)}
	<p class="p-6 text-muted" role="status">{m.loading()}</p>
{:else if list.current === null}
	<main class="p-6">
		<p>{m.list_not_found()}</p>
		<a class="mt-3 inline-block text-accent underline" href={resolve('/')}>{m.lists_title()}</a>
	</main>
{:else}
	<header
		class="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-surface px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
	>
		<button
			class="grid size-11 place-items-center rounded-lg lg:hidden"
			onclick={() => navOpen.set(true)}
			aria-label={m.open_menu()}
			data-testid="open-nav"
		>
			<Menu size={24} />
		</button>
		<h1 class="min-w-0 flex-1 truncate px-2 text-xl font-bold lg:pl-4" data-testid="list-title">
			{list.current.name}
		</h1>
		<StatusPill />
		<button
			class="grid size-11 place-items-center rounded-lg"
			onclick={() => openLayer('share', true)}
			aria-label={m.share()}
			data-testid="share-open"
		>
			<UserPlus size={24} />
		</button>
		<div class="relative">
			<button
				class="grid size-11 place-items-center rounded-lg"
				onclick={() => (menu = menu === 'closed' ? 'open' : 'closed')}
				aria-label={m.list_menu()}
				aria-expanded={menu !== 'closed'}
				data-testid="list-menu"
			>
				<EllipsisVertical size={24} />
			</button>
			{#if menu !== 'closed'}
				<div
					class="absolute top-full right-0 z-20 mt-1 w-64 rounded-xl border border-line bg-surface p-2 shadow-xl"
				>
					{#if menu === 'open'}
						<a
							class="flex min-h-11 w-full items-center rounded-lg px-3 text-left hover:bg-surface-2"
							href={resolve('/lists/[id]/history', { id: listId })}
							data-testid="menu-history"
						>
							{m.history()}
						</a>
						<a
							class="flex min-h-11 w-full items-center rounded-lg px-3 text-left hover:bg-surface-2"
							href={resolve('/settings')}
							data-testid="menu-settings"
						>
							{m.settings_open()}
						</a>
						<button
							class="flex min-h-11 w-full items-center rounded-lg px-3 text-left hover:bg-surface-2"
							onclick={() => {
								renameValue = list.current && list.current !== 'loading' ? list.current.name : '';
								menu = 'rename';
							}}
							data-testid="menu-rename"
						>
							{m.list_rename()}
						</button>
						<button
							class="flex min-h-11 w-full items-center rounded-lg px-3 text-left text-danger hover:bg-surface-2"
							onclick={() => (menu = 'delete')}
							data-testid="menu-delete"
						>
							{m.list_delete()}
						</button>
					{:else if menu === 'rename'}
						<form onsubmit={rename} class="flex gap-2">
							<input
								class="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2"
								bind:value={renameValue}
								aria-label={m.list_rename()}
								data-testid="rename-input"
							/>
							<button class="rounded-lg bg-accent px-3 font-semibold text-accent-fg">
								{m.save()}
							</button>
						</form>
					{:else}
						<p class="px-2 py-1">{m.list_delete_confirm({ name: list.current.name })}</p>
						<div class="flex gap-2 pt-1">
							<button
								class="flex-1 rounded-lg bg-danger px-3 py-2.5 font-semibold text-bg"
								onclick={remove}
								data-testid="confirm-delete"
							>
								{m.delete()}
							</button>
							<button
								class="flex-1 rounded-lg border border-line px-3 py-2.5"
								onclick={() => (menu = 'closed')}
							>
								{m.cancel()}
							</button>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</header>

	<main class="mx-auto w-full max-w-[44rem] flex-1 pb-[max(6rem,env(safe-area-inset-bottom))]">
		<InstallBanner hasItems={items.current.some((i) => !i.deleted_at)} />
		<div class="sticky top-[3.75rem] z-10 bg-bg px-4 pt-3 pb-2">
			<QuickAdd {listId} bind:input={quickInput} />
			{#if storesInUse.length}
				<div
					class="mt-2 flex [scrollbar-width:none] gap-2 overflow-x-auto pb-1"
					role="group"
					aria-label={m.store_filter()}
				>
					<button
						class="min-h-10 shrink-0 rounded-full border-2 px-4 {storeFilter === null
							? 'border-accent bg-surface-2 font-semibold'
							: 'border-line'}"
						aria-pressed={storeFilter === null}
						onclick={() => (storeFilter = null)}
					>
						{m.store_all()}
					</button>
					{#each storesInUse as s (s.id)}
						<button
							class="flex min-h-10 shrink-0 items-center gap-2 rounded-full border-2 px-3 {storeFilter ===
							s.id
								? 'border-accent bg-surface-2 font-semibold'
								: 'border-line'}"
							aria-pressed={storeFilter === s.id}
							onclick={() => (storeFilter = storeFilter === s.id ? null : s.id)}
							data-testid={`chip-${s.slug ?? s.id}`}
						>
							<StoreBadge store={s} size={20} />{s.name}
						</button>
					{/each}
				</div>
			{/if}
		</div>

		{#if openCount === 0}
			<div
				class="flex flex-col items-center gap-2 px-6 py-12 text-center text-muted"
				data-testid="empty"
			>
				<ShoppingBasket size={48} />
				<p class="text-xl font-semibold text-fg">{m.items_empty()}</p>
				<p>{m.items_empty_hint()}</p>
			</div>
		{/if}

		{#each groups as g (g.category?.id ?? 'none')}
			<section aria-label={categoryLabel(g.category)} data-testid="group">
				<h2
					class="flex items-center gap-2 px-4 pt-4 pb-1 text-sm font-semibold tracking-wide text-muted uppercase"
				>
					<CategoryCircle category={g.category} size={22} />{categoryLabel(g.category)}
				</h2>
				<ul>
					{#each g.items as item (item.id)}
						<ItemRow
							{item}
							category={categoryMap.get(item.category_id ?? '') ?? g.category}
							store={storeOf(item)}
							users={userMap}
							showAdder={memberCount.current > 1}
							photo={photoOf.current[item.id] ?? null}
							onOpen={() => openLayer('sheet', item.id)}
							onCheck={() => checkItem(item)}
							onReadd={() => readdItem(item.id)}
						/>
					{/each}
				</ul>
			</section>
		{/each}

		{#if recent.length}
			<section aria-labelledby="recent-h" class="mt-6 border-t border-line" data-testid="recent">
				<h2 id="recent-h" class="px-4 pt-4 pb-1 text-lg font-bold">{m.recently_checked()}</h2>
				<ul>
					{#each recent.slice(0, checkedLimit) as item (item.id)}
						<ItemRow
							{item}
							category={categoryMap.get(item.category_id ?? '') ?? null}
							store={null}
							users={userMap}
							showAdder={false}
							photo={photoOf.current[item.id] ?? null}
							onOpen={() => openLayer('sheet', item.id)}
							onCheck={() => {}}
							onReadd={() => readdItem(item.id)}
						/>
					{/each}
				</ul>
				{#if recent.length > checkedLimit}
					<button
						class="mx-4 my-2 min-h-11 rounded-lg px-3 text-accent underline"
						onclick={() => (checkedLimit += 30)}
					>
						{m.show_more()}
					</button>
				{/if}
			</section>
		{/if}
	</main>

	{#if sheetId}
		<ItemSheet itemId={sheetId} {listId} onClose={() => closeLayer('sheet')} />
	{/if}
	{#if sharing}
		<ShareDialog {listId} onClose={() => closeLayer('share')} />
	{/if}
{/if}
