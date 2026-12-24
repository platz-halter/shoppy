<script lang="ts">
	import { splitMatch } from '#lib/quickadd/highlight.js';

	/** A product name with the part the user typed in bold. */
	let { name, query }: { name: string; query: string } = $props();
	const parts = $derived(splitMatch(name, query));
</script>

{parts.before}{#if parts.match}<b class="font-bold text-fg">{parts.match}</b>{/if}{parts.after}
