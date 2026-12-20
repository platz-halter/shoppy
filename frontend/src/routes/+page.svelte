<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';

	let status = $state('…');

	onMount(async () => {
		try {
			const r = await fetch('/api/health');
			status = ((await r.json()) as { status: string }).status;
		} catch {
			status = 'offline';
		}
	});
</script>

<main class="mx-auto max-w-xl p-6">
	<h1 class="text-3xl font-bold">{m.app_name()}</h1>
	<p class="mt-2 text-lg">{m.app_tagline()}</p>
	<p class="mt-4" data-testid="backend-status">{m.backend_status({ status })}</p>
</main>
