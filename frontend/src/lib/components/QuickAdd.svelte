<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { addFromInput } from '#lib/actions.js';
	import { categoryLabel } from '#lib/categories.js';
	import { effective } from '#lib/grouping.js';
	import { guessCategory } from '#lib/quickadd/categorize.js';
	import { suggest, findExact } from '#lib/quickadd/matcher.js';
	import { normalizeName } from '#lib/quickadd/normalize.js';
	import { matchStore, parseInput } from '#lib/quickadd/parser.js';
	import { relTime } from '#lib/time.js';
	import { showToast } from '#lib/toast.js';
	import type { ItemRow, StoreRow } from '#lib/db/types.js';
	import CategoryCircle from './CategoryCircle.svelte';
	import MatchText from './MatchText.svelte';
	import StoreBadge from './StoreBadge.svelte';
	import { Check, Plus } from '@lucide/svelte';

	let { listId, input = $bindable() }: { listId: string; input?: HTMLInputElement } = $props();

	let value = $state('');
	let active = $state(-1);
	let focused = $state(false);
	let blurTimer: ReturnType<typeof setTimeout> | undefined;
	// Delay hiding so a tap on a suggestion still lands; a re-focus must cancel the pending hide.
	const onFocus = () => {
		clearTimeout(blurTimer);
		focused = true;
	};
	const onBlur = () => {
		blurTimer = setTimeout(() => (focused = false), 120);
	};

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
	const memory = live(
		() => null,
		() => db.name_memory.toArray(),
		[]
	);

	const parsed = $derived(parseInput(value));
	const liveItems = $derived(items.current.filter((i) => !i.deleted_at));
	const matches = $derived(focused ? suggest(liveItems, parsed.name) : []);

	type Row = { kind: 'item'; item: ItemRow } | { kind: 'new' };
	// The "add new" row sits last, so the arrow keys reach real suggestions first and Enter keeps
	// adding the typed text. It is shown whenever the typed name is not already on the list.
	const rows = $derived<Row[]>([
		...matches.map((item): Row => ({ kind: 'item', item })),
		...(focused && normalizeName(parsed.name) && !findExact(liveItems, parsed.name)
			? [{ kind: 'new' } as const]
			: [])
	]);

	const categoryOf = (id: string | null) => categories.current.find((c) => c.id === id) ?? null;
	const storeOf = (id: string | null) => stores.current.find((s) => s.id === id) ?? null;
	const guessed = $derived(
		categoryOf(
			guessCategory(
				parsed.name,
				categories.current,
				new Map(memory.current.map((r) => [r.name_norm, r.category_id]))
			)
		)
	);
	const isChecked = (it: ItemRow) => it.status === 'checked';
	const storeFor = (it: ItemRow) => storeOf(effective(it).store_id);
	const typedStore = $derived(matchStore(parsed.storeQuery, stores.current, normalizeName));

	$effect(() => {
		// keep the highlighted row valid while the list changes
		if (active >= rows.length) active = -1;
	});
	$effect(() => {
		if (active >= 0) document.getElementById(`qa-${active}`)?.scrollIntoView({ block: 'nearest' });
	});

	// The panel must fit above the on-screen keyboard.
	let form = $state<HTMLFormElement>();
	let maxHeight = $state(420);
	function measure() {
		if (!form) return;
		const vv = window.visualViewport;
		const bottomOfViewport = vv ? vv.offsetTop + vv.height : window.innerHeight;
		const room = bottomOfViewport - form.getBoundingClientRect().bottom - 12;
		maxHeight = Math.max(160, Math.min(420, room));
	}
	$effect(() => {
		if (!rows.length) return;
		measure();
		const vv = window.visualViewport;
		vv?.addEventListener('resize', measure);
		vv?.addEventListener('scroll', measure);
		return () => {
			vv?.removeEventListener('resize', measure);
			vv?.removeEventListener('scroll', measure);
		};
	});

	async function submit(text: string) {
		const t = text.trim();
		if (!t) return;
		// Clear first: the next entry may start before the (async) add below has finished.
		value = '';
		active = -1;
		const r = await addFromInput(listId, t);
		if (r.kind === 'exists') showToast(m.quickadd_exists({ name: r.name }));
		else if (r.kind === 'readded') showToast(m.quickadd_readded({ name: r.name }));
	}

	function choose(i: number) {
		const row = rows[i];
		if (row.kind === 'new') return void submit(value);
		const name = row.item.name;
		void submit(parsed.quantity ? `${parsed.quantity} ${name}` : name);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' && rows.length) {
			e.preventDefault();
			active = (active + 1) % rows.length;
		} else if (e.key === 'ArrowUp' && rows.length) {
			e.preventDefault();
			active = active <= 0 ? rows.length - 1 : active - 1;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (active >= 0) choose(active);
			else void submit(value);
		} else if (e.key === 'Escape') {
			active = -1;
			value = '';
		}
	}
</script>

<form
	bind:this={form}
	class="relative"
	onsubmit={(e) => {
		e.preventDefault();
		void submit(value);
	}}
>
	<label class="sr-only" for="quickadd">{m.quickadd_label()}</label>
	<div
		class="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 shadow-sm focus-within:border-accent"
	>
		<input
			id="quickadd"
			bind:this={input}
			bind:value
			{onkeydown}
			onfocus={onFocus}
			onblur={onBlur}
			type="text"
			role="combobox"
			aria-expanded={rows.length > 0}
			aria-controls="quickadd-suggestions"
			aria-activedescendant={active >= 0 ? `qa-${active}` : undefined}
			aria-autocomplete="list"
			autocomplete="off"
			autocapitalize="sentences"
			enterkeyhint="done"
			placeholder={m.quickadd_placeholder()}
			class="min-w-0 flex-1 bg-transparent py-3.5 text-lg outline-none placeholder:text-muted"
			data-testid="quickadd"
		/>
		<button
			type="submit"
			class="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-accent-fg"
			aria-label={m.quickadd_label()}
			data-testid="quickadd-submit"
		>
			<Plus size={22} />
		</button>
	</div>

	{#if rows.length}
		<ul
			id="quickadd-suggestions"
			role="listbox"
			aria-label={m.suggestions()}
			class="absolute inset-x-0 top-full z-20 mt-1.5 divide-y divide-line overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface shadow-xl"
			style="max-height:{maxHeight}px"
		>
			{#each rows as row, i (row.kind === 'item' ? row.item.id : 'new')}
				<li
					id={`qa-${i}`}
					role="option"
					aria-selected={i === active}
					class="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2 {i === active
						? 'bg-surface-2'
						: ''}"
					onmousedown={(e) => {
						e.preventDefault();
						choose(i);
					}}
					data-testid={row.kind === 'new' ? 'suggestion-new' : 'suggestion'}
				>
					{#if row.kind === 'item'}
						{@render itemRow(row.item)}
					{:else}
						{@render newRow()}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</form>

{#snippet itemRow(it: ItemRow)}
	<span data-testid="suggestion-icon">
		<CategoryCircle category={categoryOf(it.category_id)} size={34} />
	</span>
	<span class="min-w-0 flex-1">
		<span class="block truncate text-lg {isChecked(it) ? 'text-muted' : ''}">
			<MatchText name={it.name} query={parsed.name} />
		</span>
		{@render details(it)}
	</span>
	{#if isChecked(it)}
		<span
			class="grid size-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent"
			role="img"
			aria-label={m.suggestion_readd()}
			data-testid="suggestion-add"
		>
			<Plus size={20} />
		</span>
	{:else}
		<span
			class="flex shrink-0 items-center gap-1 text-sm text-muted"
			data-testid="suggestion-onlist"
		>
			<Check size={18} />
			{m.suggestion_on_list()}
		</span>
	{/if}
{/snippet}

{#snippet details(it: ItemRow)}
	{#if isChecked(it) || effective(it).quantity || effective(it).brand || storeFor(it)}
		<span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted">
			{#if isChecked(it)}
				<span>
					{m.suggestion_checked_ago({
						when: it.checked_at ? relTime(it.checked_at) : m.recently_checked()
					})}
				</span>
			{/if}
			{#if effective(it).quantity}<span>{effective(it).quantity}</span>{/if}
			{#if effective(it).brand}<span>{effective(it).brand}</span>{/if}
			{@render storeBadge(storeFor(it))}
		</span>
	{/if}
{/snippet}

{#snippet storeBadge(store: StoreRow | null)}
	{#if store}<StoreBadge {store} size={18} />{/if}
{/snippet}

{#snippet newRow()}
	<span data-testid="suggestion-icon">
		<CategoryCircle category={guessed} size={34} />
	</span>
	<span class="min-w-0 flex-1">
		<span class="block truncate text-lg font-medium">
			{m.suggestion_add_new({ name: parsed.name })}
		</span>
		<span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted">
			{#if parsed.quantity}
				<span class="rounded-full bg-surface-2 px-2 py-0.5 text-fg" data-testid="suggestion-qty">
					{parsed.quantity}
				</span>
			{/if}
			{@render storeBadge(typedStore)}
			{#if guessed}<span>{categoryLabel(guessed)}</span>{/if}
		</span>
	</span>
	<span
		class="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-fg"
		aria-hidden="true"
		data-testid="suggestion-new-add"
	>
		<Plus size={20} />
	</span>
{/snippet}
