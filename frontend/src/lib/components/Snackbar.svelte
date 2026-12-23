<script lang="ts">
	import { dismissToast, toasts } from '#lib/toast.js';
</script>

<div
	class="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-center gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
	role="status"
	aria-live="polite"
>
	{#each $toasts as t (t.id)}
		<div
			class="pointer-events-auto flex w-full max-w-md items-center justify-between gap-3 rounded-xl bg-fg px-4 py-3 text-bg shadow-xl"
			data-testid="toast"
		>
			<span class="text-base">{t.text}</span>
			{#if t.actionLabel}
				<button
					class="min-h-10 shrink-0 rounded-lg px-3 font-bold underline"
					onclick={() => {
						t.onAction?.();
						dismissToast(t.id);
					}}
					data-testid="toast-action"
				>
					{t.actionLabel}
				</button>
			{/if}
		</div>
	{/each}
</div>
