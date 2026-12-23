<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { addFromInput } from '#lib/actions.js';
	import { suggest } from '#lib/quickadd/matcher.js';
	import { parseInput } from '#lib/quickadd/parser.js';
	import { showToast } from '#lib/toast.js';
	import { Plus } from '@lucide/svelte';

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
	const parsed = $derived(parseInput(value));
	const suggestions = $derived(
		focused
			? suggest(
					items.current.filter((i) => !i.deleted_at),
					parsed.name
				)
			: []
	);

	$effect(() => {
		// keep the highlighted row valid while the list changes
		if (active >= suggestions.length) active = -1;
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
		const name = suggestions[i].name;
		void submit(parsed.quantity ? `${parsed.quantity} ${name}` : name);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' && suggestions.length) {
			e.preventDefault();
			active = (active + 1) % suggestions.length;
		} else if (e.key === 'ArrowUp' && suggestions.length) {
			e.preventDefault();
			active = active <= 0 ? suggestions.length - 1 : active - 1;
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
			aria-expanded={suggestions.length > 0}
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

	{#if suggestions.length}
		<ul
			id="quickadd-suggestions"
			role="listbox"
			aria-label={m.suggestions()}
			class="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
		>
			{#each suggestions as s, i (s.id)}
				<li
					id={`qa-${i}`}
					role="option"
					aria-selected={i === active}
					class="flex min-h-12 cursor-pointer items-center justify-between px-4 text-lg {i ===
					active
						? 'bg-surface-2'
						: ''}"
					onmousedown={(e) => {
						e.preventDefault();
						choose(i);
					}}
				>
					<span class={s.status === 'checked' ? 'text-muted' : ''}>{s.name}</span>
					{#if s.status === 'checked'}
						<span class="text-sm text-muted">{m.recently_checked()}</span>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</form>
