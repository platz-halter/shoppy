<script lang="ts">
	import BottomSheet from './BottomSheet.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { Share, SquarePlus, EllipsisVertical, Check } from '@lucide/svelte';

	let { platform, onClose }: { platform: 'ios' | 'android'; onClose: () => void } = $props();

	const steps = $derived(
		platform === 'ios'
			? [
					{ icon: Share, text: m.install_ios_step_share() },
					{ icon: SquarePlus, text: m.install_ios_step_add() },
					{ icon: Check, text: m.install_ios_step_confirm() }
				]
			: [
					{ icon: EllipsisVertical, text: m.install_android_step_menu() },
					{ icon: SquarePlus, text: m.install_android_step_add() },
					{ icon: Check, text: m.install_android_step_confirm() }
				]
	);
</script>

<BottomSheet label={m.install_howto_title()} testid={`install-${platform}-sheet`} {onClose}>
	<h2 class="mb-4 text-xl font-bold">{m.install_howto_title()}</h2>
	<ol class="flex flex-col gap-4">
		{#each steps as s, i (i)}
			<li class="flex items-start gap-3">
				<span
					class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-accent"
				>
					<s.icon size={22} />
				</span>
				<span class="pt-1.5 text-lg"><b>{i + 1}.</b> {s.text}</span>
			</li>
		{/each}
	</ol>
	{#if platform === 'ios'}
		<p class="mt-5 rounded-lg bg-surface-2 p-3 text-sm text-muted">
			{m.install_ios_storage_hint()}
		</p>
	{/if}
	<button
		class="mt-5 min-h-12 w-full rounded-xl bg-accent px-4 text-lg font-semibold text-accent-fg"
		onclick={onClose}
		data-testid="install-got-it"
	>
		{m.install_got_it()}
	</button>
</BottomSheet>
