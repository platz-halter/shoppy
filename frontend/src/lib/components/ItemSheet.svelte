<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { deleteItem, setOverride, updateItem } from '#lib/actions.js';
	import { effective } from '#lib/grouping.js';
	import { relTime } from '#lib/time.js';
	import { showToast } from '#lib/toast.js';
	import type { ItemRow, Override } from '#lib/db/types.js';
	import CategoryPicker from './CategoryPicker.svelte';
	import PhotoStrip from './PhotoStrip.svelte';
	import StoreBadge from './StoreBadge.svelte';
	import { Trash2, X } from '@lucide/svelte';

	let { itemId, listId, onClose }: { itemId: string; listId: string; onClose: () => void } =
		$props();

	const item = live(
		() => itemId,
		(id) => db.items.get(id),
		undefined as ItemRow | undefined
	);
	const stores = live(
		() => listId,
		async (id) =>
			(await db.stores.filter((s) => s.list_id === null || s.list_id === id).toArray()).sort(
				(a, b) => a.sort_order - b.sort_order
			),
		[]
	);
	const users = live(
		() => null,
		() => db.users.toArray(),
		[]
	);
	const who = (id: string | null | undefined) =>
		users.current.find((u) => u.id === id)?.display_name ?? '?';

	// "Nur dieses Mal": while on, edits go to item.override instead of the saved values.
	let once = $state<boolean | null>(null);
	$effect(() => {
		if (once === null && item.current) once = item.current.override !== null;
	});
	const onceOn = $derived(once === true);

	const it = $derived(item.current);
	const eff = $derived(it ? effective(it) : null);

	const storeOn = (id: string | null) =>
		id === (onceOn ? (eff?.store_id ?? null) : (it?.store_id ?? null));

	type Field = 'quantity' | 'brand' | 'note';
	const FIELDS: { key: Field; label: () => string }[] = [
		{ key: 'quantity', label: () => m.field_quantity() },
		{ key: 'brand', label: () => m.field_brand() },
		{ key: 'note', label: () => m.field_note() }
	];

	/** What the text field shows: in once-mode only the override (the saved value becomes the hint). */
	function shown(field: Field): string {
		if (!it) return '';
		if (onceOn) return it.override && field in it.override ? (it.override[field] ?? '') : '';
		return it[field] ?? '';
	}

	async function commit(field: Field | 'store_id', raw: string | null) {
		if (!it) return;
		const value = raw === null || raw.trim() === '' ? null : raw.trim();
		if (onceOn) {
			const next: Override = { ...(it.override ?? {}) };
			if (value === null && field !== 'store_id') delete next[field];
			else next[field] = value;
			await setOverride(it.id, Object.keys(next).length ? next : null);
		} else {
			if (value === (it[field] ?? null)) return;
			await updateItem(it.id, { [field]: value });
		}
	}

	async function commitName(raw: string) {
		if (!it) return;
		const name = raw.trim();
		if (name && name !== it.name) await updateItem(it.id, { name });
	}

	async function remove() {
		if (!it) return;
		const name = it.name;
		onClose();
		await deleteItem(it.id);
		showToast(m.item_deleted({ name }));
	}

	let dialog: HTMLDivElement;
	let opener: Element | null = null;
	onMount(() => {
		opener = document.activeElement;
		dialog.focus();
		return () => (opener as HTMLElement | null)?.focus?.();
	});
	// The item vanished (deleted elsewhere): close.
	$effect(() => {
		if (item.current === undefined && once !== null) onClose();
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window {onkeydown} />

<div
	class="fixed inset-0 z-40 flex items-end justify-center bg-overlay md:items-center"
	role="presentation"
>
	<button
		class="absolute inset-0 cursor-default"
		aria-label={m.close()}
		onclick={onClose}
		tabindex="-1"
	></button>
	<div
		bind:this={dialog}
		role="dialog"
		aria-modal="true"
		aria-label={m.sheet_label()}
		tabindex="-1"
		class="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-2xl bg-surface p-4 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl outline-none md:max-w-lg md:rounded-2xl md:pb-6"
		data-testid="item-sheet"
	>
		{#if it && eff}
			<div class="mx-auto mb-3 h-1.5 w-12 rounded-full bg-line md:hidden" aria-hidden="true"></div>
			<div class="flex items-start gap-2">
				<label class="block flex-1">
					<span class="mb-1 block text-sm font-medium text-muted">{m.field_name()}</span>
					<input
						class="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-xl font-medium"
						value={it.name}
						onchange={(e) => commitName(e.currentTarget.value)}
						data-testid="field-name"
					/>
				</label>
				<button
					class="mt-6 grid size-11 place-items-center rounded-lg bg-danger/15 text-danger"
					onclick={remove}
					aria-label={m.delete_item()}
					data-testid="delete-item"
				>
					<Trash2 size={22} />
				</button>
				<button
					class="mt-6 grid size-11 place-items-center rounded-lg md:hidden"
					onclick={onClose}
					aria-label={m.close()}
				>
					<X size={22} />
				</button>
			</div>

			<div class="mt-4 rounded-xl bg-surface-2 p-3">
				<label class="flex min-h-11 items-center justify-between gap-3">
					<span class="font-semibold">{m.once_toggle()}</span>
					<input
						type="checkbox"
						role="switch"
						class="size-6 accent-[var(--accent)]"
						checked={onceOn}
						onchange={(e) => (once = e.currentTarget.checked)}
						data-testid="once-toggle"
					/>
				</label>
				<p class="text-sm text-muted">{m.once_hint()}</p>
				{#if it.override}
					<button
						class="mt-2 rounded-lg border border-line px-3 py-2 text-sm font-semibold"
						onclick={() => setOverride(it.id, null)}
						data-testid="once-reset"
					>
						{m.once_reset()}
					</button>
				{/if}
			</div>

			<div class="mt-4 grid grid-cols-2 gap-3">
				{#each FIELDS as f (f.key)}
					<label class="block {f.key === 'note' ? 'col-span-2' : ''}">
						<span class="mb-1 block text-sm font-medium text-muted">{f.label()}</span>
						<input
							class="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-lg"
							value={shown(f.key)}
							placeholder={onceOn && it[f.key] ? m.saved_value({ value: it[f.key] ?? '' }) : ''}
							onchange={(e) => commit(f.key, e.currentTarget.value)}
							data-testid={`field-${f.key}`}
						/>
					</label>
				{/each}
			</div>

			<div class="mt-4">
				<span class="mb-2 block text-sm font-semibold tracking-wide text-muted uppercase">
					{m.field_store()}
				</span>
				<div class="flex flex-wrap gap-2" role="group" aria-label={m.field_store()}>
					{#each [null, ...stores.current] as s (s?.id ?? 'none')}
						<button
							type="button"
							class="flex min-h-11 items-center gap-2 rounded-full border-2 px-3 {storeOn(
								s?.id ?? null
							)
								? 'border-accent bg-surface-2'
								: 'border-line'}"
							aria-pressed={storeOn(s?.id ?? null)}
							onclick={() => commit('store_id', s?.id ?? null)}
							data-testid={`store-${s?.slug ?? 'none'}`}
						>
							{#if s}<StoreBadge store={s} size={22} /><span>{s.name}</span>{:else}<span>
									{m.store_none()}
								</span>{/if}
						</button>
					{/each}
				</div>
			</div>

			<div class="mt-5">
				<CategoryPicker
					{listId}
					selectedId={it.category_id}
					onSelect={(id: string) => updateItem(it.id, { category_id: id })}
				/>
			</div>

			<div class="mt-5">
				<PhotoStrip itemId={it.id} {listId} />
			</div>

			<div class="mt-5 space-y-0.5 border-t border-line pt-3 text-sm text-muted">
				<p>{m.meta_created_by({ name: who(it.created_by) })}</p>
				<p>{m.meta_added_by({ name: who(it.added_by), when: relTime(it.added_at) })}</p>
				{#if it.checked_by && it.checked_at}
					<p>{m.meta_checked_by({ name: who(it.checked_by), when: relTime(it.checked_at) })}</p>
				{/if}
			</div>
		{/if}
	</div>
</div>
