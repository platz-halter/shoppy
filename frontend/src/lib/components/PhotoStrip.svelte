<script lang="ts">
	import { onDestroy } from 'svelte';
	import { page } from '$app/state';
	import { closeLayer, openLayer } from '#lib/layers.js';
	import { m } from '#lib/paraglide/messages.js';
	import { db } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { queueUpload, removePhoto } from '#lib/uploads.js';
	import { Camera, Image as ImageIcon, X } from '@lucide/svelte';

	let { itemId, listId }: { itemId: string; listId: string } = $props();

	const photos = live(
		() => itemId,
		async (id) =>
			(await db.images.where('item_id').equals(id).toArray()).filter((i) => !i.deleted_at),
		[]
	);
	const pending = live(
		() => itemId,
		async (id) => (await db.pending_uploads.toArray()).filter((p) => p.item_id === id),
		[]
	);

	// Object URLs for photos that are still waiting to be uploaded.
	const urls: Record<string, string> = {};
	const urlFor = (id: string, blob: Blob) => {
		return (urls[id] ??= URL.createObjectURL(blob));
	};
	onDestroy(() => Object.values(urls).forEach((u) => URL.revokeObjectURL(u)));

	// The full-size viewer is a history entry: Back closes it before the item sheet.
	const viewing = $derived(page.state.photo ?? null);

	async function pick(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = ''; // allow picking the same file again
		for (const f of files) await queueUpload(itemId, listId, f);
	}
	// Escape closes only the viewer, not the item sheet behind it (capture runs first).
	function onKeyCapture(e: KeyboardEvent) {
		if (viewing && e.key === 'Escape') {
			e.stopPropagation();
			closeLayer('photo');
		}
	}
	const btn = 'flex min-h-11 items-center gap-2 rounded-xl border border-line px-4 font-medium';
</script>

<svelte:window onkeydowncapture={onKeyCapture} />

<div data-testid="photos">
	<h3 class="mb-2 text-sm font-semibold tracking-wide text-muted uppercase">{m.photos()}</h3>
	<div class="flex flex-wrap gap-2">
		<label class={btn}>
			<Camera size={20} />{m.photo_camera()}
			<input
				class="sr-only"
				type="file"
				accept="image/*"
				capture="environment"
				onchange={pick}
				data-testid="photo-camera"
			/>
		</label>
		<label class={btn}>
			<ImageIcon size={20} />{m.photo_gallery()}
			<input
				class="sr-only"
				type="file"
				accept="image/*"
				multiple
				onchange={pick}
				data-testid="photo-gallery"
			/>
		</label>
	</div>

	{#if photos.current.length || pending.current.length}
		<ul class="mt-3 grid grid-cols-3 gap-2" data-testid="photo-list">
			{#each photos.current as p (p.id)}
				<li
					class="relative aspect-square overflow-hidden rounded-xl bg-surface-2"
					data-testid="photo"
				>
					<button
						class="size-full"
						onclick={() => openLayer('photo', p.id)}
						aria-label={m.photo_view()}
					>
						<img
							class="size-full object-cover"
							src={`/api/images/${p.id}/thumb`}
							alt=""
							loading="lazy"
						/>
					</button>
					<button
						class="absolute top-1 right-1 grid size-8 place-items-center rounded-full bg-black/60 text-white"
						onclick={() => removePhoto(p.id)}
						aria-label={m.photo_delete()}
						data-testid="photo-delete"
					>
						<X size={18} />
					</button>
				</li>
			{/each}
			{#each pending.current as p (p.id)}
				<li
					class="relative aspect-square overflow-hidden rounded-xl bg-surface-2"
					data-testid="photo-pending"
				>
					<img class="size-full object-cover opacity-60" src={urlFor(p.id, p.blob)} alt="" />
					<span
						class="absolute inset-x-0 bottom-0 bg-black/60 px-1 py-0.5 text-center text-xs text-white"
					>
						{m.photo_waiting()}
					</span>
					<button
						class="absolute top-1 right-1 grid size-8 place-items-center rounded-full bg-black/60 text-white"
						onclick={() => removePhoto(p.id)}
						aria-label={m.photo_delete()}
					>
						<X size={18} />
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>

{#if viewing}
	<div
		class="fixed inset-0 z-50 grid place-items-center bg-black/90 p-2"
		role="dialog"
		aria-modal="true"
		aria-label={m.photo_view()}
		tabindex="-1"
		onpointerdown={() => closeLayer('photo')}
	>
		<img
			class="max-h-full max-w-full object-contain"
			src={`/api/images/${viewing}`}
			alt=""
			data-testid="photo-full"
		/>
		<button
			class="absolute top-3 right-3 grid size-12 place-items-center rounded-full bg-white/20 text-white"
			aria-label={m.photo_close()}
			onclick={() => closeLayer('photo')}
		>
			<X size={26} />
		</button>
	</div>
{/if}
