<script lang="ts">
	import { m } from '#lib/paraglide/messages.js';
	import { install, shouldShowBanner } from '#lib/install.svelte.js';
	import InstallHowTo from './InstallHowTo.svelte';
	import { Download, X } from '@lucide/svelte';

	let { hasItems }: { hasItems: boolean } = $props();
	let howto = $state(false);
	const show = $derived(shouldShowBanner(install.input(hasItems)));

	function primary() {
		if (install.canPrompt) void install.prompt();
		else howto = true;
	}
</script>

{#if show}
	<div
		class="mx-4 mt-3 flex items-start gap-3 rounded-2xl border border-line bg-surface p-3 shadow-sm"
		data-testid="install-banner"
	>
		<span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-accent-fg">
			<Download size={22} />
		</span>
		<div class="min-w-0 flex-1">
			<p class="font-semibold">{m.install_title()}</p>
			<p class="text-sm text-muted">{m.install_text()}</p>
			<button
				class="mt-2 min-h-11 rounded-lg bg-accent px-4 font-semibold text-accent-fg"
				onclick={primary}
				data-testid={install.canPrompt ? 'install-button' : 'install-howto'}
			>
				{install.canPrompt ? m.install_button() : m.install_howto()}
			</button>
		</div>
		<button
			class="grid size-11 shrink-0 place-items-center rounded-lg text-muted"
			onclick={() => install.dismiss()}
			aria-label={m.install_dismiss()}
			data-testid="install-dismiss"
		>
			<X size={20} />
		</button>
	</div>
{/if}

{#if howto && install.platform !== 'desktop'}
	<InstallHowTo platform={install.platform} onClose={() => (howto = false)} />
{/if}
