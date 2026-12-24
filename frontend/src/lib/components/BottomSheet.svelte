<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { fade, fly } from 'svelte/transition';
	import { m } from '#lib/paraglide/messages.js';
	import { dismissable, motionMs } from '#lib/sheet.js';

	let {
		label,
		testid,
		onClose,
		children
	}: { label: string; testid: string; onClose: () => void; children: Snippet } = $props();

	let panel = $state<HTMLDivElement>();
	let opener: Element | null = null;
	onMount(() => {
		opener = document.activeElement;
		panel?.focus();
		return () => (opener as HTMLElement | null)?.focus?.();
	});

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.stopPropagation();
			onClose();
		}
	}
</script>

<svelte:window {onkeydown} />

<div
	class="fixed inset-0 z-40 flex items-end justify-center bg-overlay md:items-center"
	role="presentation"
	transition:fade|global={{ duration: motionMs() }}
>
	<button
		class="absolute inset-0 cursor-default touch-none"
		aria-label={m.close()}
		onclick={onClose}
		tabindex="-1"
	></button>
	<div
		bind:this={panel}
		{@attach dismissable({ onClose })}
		transition:fly|global={{ y: panel?.offsetHeight ?? 400, duration: motionMs(), opacity: 1 }}
		role="dialog"
		aria-modal="true"
		aria-label={label}
		tabindex="-1"
		class="relative max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-2xl bg-surface p-4 pb-[max(2rem,env(safe-area-inset-bottom))] shadow-2xl outline-none md:max-w-lg md:rounded-2xl md:pb-6"
		data-testid={testid}
	>
		<!-- Grab handle: a generous touch target that starts the drag-to-close even over controls. -->
		<div
			class="-mx-4 -mt-4 mb-1 flex h-9 touch-none items-center justify-center md:hidden"
			data-sheet-handle
			data-testid="sheet-handle"
			aria-hidden="true"
		>
			<div class="h-1.5 w-12 rounded-full bg-line"></div>
		</div>
		{@render children()}
	</div>
</div>
