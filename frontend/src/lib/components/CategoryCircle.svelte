<script lang="ts">
	import { iconFor } from '#lib/icons.js';
	import type { CategoryRow } from '#lib/db/types.js';

	let {
		category,
		size = 44
	}: { category: Pick<CategoryRow, 'icon' | 'color'> | null; size?: number } = $props();
	const Icon = $derived(iconFor(category?.icon));
</script>

<span
	class="inline-flex shrink-0 items-center justify-center rounded-full text-white"
	style="width:{size}px;height:{size}px;background:{category?.color ?? '#757575'}"
	aria-hidden="true"
>
	<Icon size={Math.round(size * 0.5)} />
</span>
