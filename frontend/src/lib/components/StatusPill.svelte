<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { engine } from '#lib/sync/index.js';
	import { CloudOff, RefreshCw } from '@lucide/svelte';

	const sync = engine.store;
	const offline = $derived(!$sync.online);
	const waiting = $derived($sync.pending > 0);
</script>

{#if offline || waiting}
	<span
		class="flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1.5 text-sm font-medium"
		data-testid="status-pill"
		title={offline ? m.status_offline() : m.status_pending({ count: $sync.pending })}
	>
		{#if offline}<CloudOff size={16} />{:else}<RefreshCw size={16} />{/if}
		<span class="hidden sm:inline">{offline ? m.status_offline() : ''}</span>
		{#if waiting}<span>{m.status_pending({ count: $sync.pending })}</span>{/if}
	</span>
{/if}
