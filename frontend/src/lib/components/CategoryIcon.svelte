<script lang="ts">
	import { iconFor } from '#lib/icons.js';

	let { name, size = 20 }: { name: string | null | undefined; size?: number } = $props();
	const Icon = $derived(iconFor(name));
</script>

<Icon {size} aria-hidden="true" />
