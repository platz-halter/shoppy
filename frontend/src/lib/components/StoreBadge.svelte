<script lang="ts">
	import { logoSlugs } from '#lib/storeLogos.js';
	import type { StoreRow } from '#lib/db/types.js';

	let { store, size = 24 }: { store: StoreRow; size?: number } = $props();
	const hasLogo = $derived(!!store.slug && $logoSlugs.has(store.slug));
</script>

{#if hasLogo}
	<img
		src={`/api/store-logos/${store.slug}`}
		alt={store.name}
		title={store.name}
		style="height:{size}px;max-width:{size * 2.5}px"
		class="inline-block shrink-0 rounded object-contain"
	/>
{:else}
	<span
		class="inline-flex shrink-0 items-center justify-center rounded font-bold ring-1 ring-black/10"
		style="min-width:{size}px;height:{size}px;padding:0 4px;font-size:{Math.round(
			size * 0.55
		)}px;background:{store.bg_color};color:{store.fg_color}"
		title={store.name}
		role="img"
		aria-label={store.name}
	>
		{store.monogram}
	</span>
{/if}
