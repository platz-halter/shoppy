<script lang="ts">
	import './layout.css';
	import { onMount } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import { m } from '#lib/paraglide/messages.js';
	import { engine } from '#lib/sync/index.js';
	import { startUploads } from '#lib/uploads.js';
	import { refreshLogos } from '#lib/storeLogos.js';
	import { navOpen } from '#lib/ui.js';
	import { applyServerPrefs, syncDocumentLang, watchSystemTheme } from '#lib/prefs.js';
	import { install } from '#lib/install.svelte.js';
	import ListNav from '#lib/components/ListNav.svelte';
	import Login from '#lib/components/Login.svelte';
	import Snackbar from '#lib/components/Snackbar.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	const sync = engine.store;
	let booting = $state(true);

	$effect(() => {
		if ($sync.me) applyServerPrefs($sync.me);
	});

	onMount(() => {
		syncDocumentLang();
		watchSystemTheme();
		install.init();
		startUploads();
		void engine.start().then(() => {
			booting = false;
			void refreshLogos();
		});
		return () => engine.stop();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>{m.app_name()}</title>
</svelte:head>

{#if booting}
	<p class="p-6 text-muted" role="status">{m.loading()}</p>
{:else if $sync.authRequired}
	<Login sessionExpired={$sync.pending > 0} />
{:else if !$sync.me}
	<p class="p-6" role="alert">{m.offline_no_data()}</p>
{:else}
	<div class="flex h-dvh">
		<aside class="hidden w-72 shrink-0 border-r border-line bg-surface lg:block">
			<ListNav />
		</aside>

		{#if $navOpen}
			<div class="fixed inset-0 z-30 flex lg:hidden" role="presentation">
				<div class="w-[80%] max-w-sm bg-surface shadow-2xl" data-testid="drawer">
					<ListNav />
				</div>
				<button class="flex-1 bg-overlay" aria-label={m.close()} onclick={() => navOpen.set(false)}
				></button>
			</div>
		{/if}

		<div class="flex min-w-0 flex-1 flex-col overflow-y-auto">
			{@render children()}
		</div>
	</div>
{/if}

<Snackbar />
