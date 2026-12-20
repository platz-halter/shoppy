<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { effective } from '#lib/grouping.js';
	import { relTime } from '#lib/time.js';
	import type { CategoryRow, ItemRow, StoreRow, UserRow } from '#lib/db/types.js';
	import CategoryCircle from './CategoryCircle.svelte';
	import StoreBadge from './StoreBadge.svelte';
	import { Check, Plus } from '@lucide/svelte';

	let {
		item,
		category,
		store,
		users,
		showAdder,
		photo = null,
		onOpen,
		onCheck,
		onReadd
	}: {
		item: ItemRow;
		category: CategoryRow | null;
		store: StoreRow | null;
		users: Map<string, UserRow>;
		showAdder: boolean;
		/** Id of the newest photo, shown instead of the category circle. */
		photo?: string | null;
		onOpen: () => void;
		onCheck: () => void;
		onReadd: () => void;
	} = $props();

	const eff = $derived(effective(item));
	const checked = $derived(item.status === 'checked');
	const adder = $derived(users.get(item.added_by));
	const checker = $derived(item.checked_by ? users.get(item.checked_by) : undefined);
	const details = $derived([eff.quantity, eff.brand].filter(Boolean).join(' · '));
</script>

<li
	class="flex items-center gap-3 px-4 py-2"
	data-testid={checked ? 'checked-item' : 'item'}
	data-name={item.name}
>
	{#if photo}
		<img
			class="size-11 shrink-0 rounded-full object-cover"
			src={`/api/images/${photo}/thumb`}
			alt=""
			loading="lazy"
			data-testid="item-photo"
		/>
	{:else}
		<CategoryCircle {category} />
	{/if}

	<button
		type="button"
		class="min-w-0 flex-1 rounded py-1 text-left"
		onclick={onOpen}
		aria-label={`${m.sheet_label()}: ${item.name}`}
	>
		<span class="block truncate text-xl leading-snug {checked ? 'text-muted line-through' : ''}">
			{item.name}
		</span>
		{#if checked}
			<span class="block truncate text-sm text-muted">
				{m.checked_by({
					name: checker?.display_name ?? '?',
					when: item.checked_at ? relTime(item.checked_at) : ''
				})}
			</span>
		{:else if details || store || eff.note || eff.once}
			<span class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
				{#if details}<span data-testid="item-details">{details}</span>{/if}
				{#if store}<StoreBadge {store} size={20} />{/if}
				{#if eff.note}<span class="truncate italic">{eff.note}</span>{/if}
				{#if eff.once}
					<span
						class="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-fg"
						data-testid="once-badge"
					>
						{m.once_badge()}
					</span>
				{/if}
			</span>
		{/if}
	</button>

	{#if showAdder && adder && !checked}
		<span
			class="grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
			style="background:{adder.avatar_color}"
			title={m.added_by({ name: adder.display_name })}
			aria-hidden="true"
		>
			{adder.display_name.slice(0, 1).toUpperCase()}
		</span>
	{/if}

	{#if checked}
		<button
			type="button"
			class="grid size-12 shrink-0 place-items-center rounded-full text-accent"
			onclick={onReadd}
			aria-label={`${m.readd()}: ${item.name}`}
			data-testid="readd"
		>
			<Plus size={30} />
		</button>
	{:else}
		<button
			type="button"
			role="checkbox"
			aria-checked="false"
			class="grid size-12 shrink-0 place-items-center"
			onclick={onCheck}
			aria-label={m.check_item({ name: item.name })}
			data-testid="check"
		>
			<span
				class="grid size-8 place-items-center rounded-md border-2 border-muted bg-surface text-accent"
			>
				<Check size={22} class="opacity-0" />
			</span>
		</button>
	{/if}
</li>
