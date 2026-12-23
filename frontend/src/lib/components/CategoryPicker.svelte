<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { createCategory } from '#lib/actions.js';
	import { categoryLabel } from '#lib/categories.js';
	import { COLOR_CHOICES, ICON_CHOICES } from '#lib/icons.js';
	import CategoryCircle from './CategoryCircle.svelte';
	import CategoryIcon from './CategoryIcon.svelte';
	import { Plus } from '@lucide/svelte';

	let {
		listId,
		selectedId,
		onSelect
	}: { listId: string; selectedId: string | null; onSelect: (id: string) => void } = $props();

	const categories = live(
		() => listId,
		async (id) =>
			(await db.categories.filter((c) => c.list_id === null || c.list_id === id).toArray()).sort(
				(a, b) => a.sort_order - b.sort_order || a.name_de.localeCompare(b.name_de, 'de')
			),
		[]
	);
	const selected = $derived(categories.current.find((c) => c.id === selectedId) ?? null);

	let creating = $state(false);
	let name = $state('');
	let icon = $state(ICON_CHOICES[0]);
	let color = $state(COLOR_CHOICES[0]);

	async function create(e: Event) {
		e.preventDefault();
		if (!name.trim()) return;
		const n = name;
		name = '';
		creating = false;
		onSelect(await createCategory(listId, { name: n, icon, color }));
	}
</script>

<section aria-labelledby="cat-h">
	<div class="mb-2 flex items-baseline justify-between">
		<h3 id="cat-h" class="text-sm font-semibold tracking-wide text-muted uppercase">
			{m.category()}
		</h3>
		<span class="text-base font-medium" data-testid="category-selected">
			{categoryLabel(selected)}
		</span>
	</div>
	<div class="flex flex-wrap gap-2.5" role="group" aria-label={m.category()}>
		{#each categories.current as c (c.id)}
			<button
				type="button"
				class="rounded-full p-0.5 {c.id === selectedId ? 'ring-4 ring-accent' : ''}"
				aria-label={categoryLabel(c)}
				aria-pressed={c.id === selectedId}
				title={categoryLabel(c)}
				onclick={() => onSelect(c.id)}
				data-testid={`cat-${c.key ?? c.id}`}
			>
				<CategoryCircle category={c} size={48} />
			</button>
		{/each}
		<button
			type="button"
			class="grid size-[52px] place-items-center rounded-full border-2 border-dashed border-line text-muted"
			aria-label={m.category_new()}
			aria-expanded={creating}
			onclick={() => (creating = !creating)}
			data-testid="cat-new"
		>
			<Plus size={22} />
		</button>
	</div>

	{#if creating}
		<form class="mt-3 space-y-3 rounded-xl border border-line bg-surface-2 p-3" onsubmit={create}>
			<label class="block">
				<span class="mb-1 block text-sm font-medium">{m.category_name()}</span>
				<input
					class="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-lg"
					bind:value={name}
					data-testid="cat-name"
				/>
			</label>
			<div>
				<span class="mb-1 block text-sm font-medium">{m.category_icon()}</span>
				<div class="flex flex-wrap gap-1.5">
					{#each ICON_CHOICES as ic (ic)}
						<button
							type="button"
							class="grid size-10 place-items-center rounded-lg {icon === ic
								? 'bg-accent text-accent-fg'
								: 'bg-surface'}"
							aria-label={ic}
							aria-pressed={icon === ic}
							onclick={() => (icon = ic)}
						>
							<CategoryIcon name={ic} size={20} />
						</button>
					{/each}
				</div>
			</div>
			<div>
				<span class="mb-1 block text-sm font-medium">{m.category_color()}</span>
				<div class="flex flex-wrap gap-2">
					{#each COLOR_CHOICES as col (col)}
						<button
							type="button"
							class="size-9 rounded-full {color === col
								? 'ring-4 ring-accent ring-offset-2 ring-offset-surface-2'
								: ''}"
							style="background:{col}"
							aria-label={col}
							aria-pressed={color === col}
							onclick={() => (color = col)}
						></button>
					{/each}
				</div>
			</div>
			<div class="flex items-center gap-3">
				<CategoryCircle category={{ icon, color }} size={44} />
				<button
					class="rounded-lg bg-accent px-4 py-2.5 font-semibold text-accent-fg disabled:opacity-50"
					disabled={!name.trim()}
					data-testid="cat-create"
				>
					{m.create()}
				</button>
				<button type="button" class="px-3 py-2.5" onclick={() => (creating = false)}>
					{m.cancel()}
				</button>
			</div>
		</form>
	{/if}
</section>
