<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { db, engine } from '#lib/sync/index.js';
	import { api } from '#lib/api.js';

	interface Preview {
		list_name: string;
		inviter: string;
		already_member: boolean;
	}
	const token = $derived(page.params.token ?? '');
	let preview = $state<Preview | null>(null);
	let state_ = $state<'loading' | 'ready' | 'invalid' | 'joining'>('loading');

	onMount(async () => {
		try {
			preview = await api<Preview>('GET', `/api/invites/${token}`);
			state_ = 'ready';
		} catch {
			state_ = 'invalid';
		}
	});

	async function openList(id: string) {
		// The list arrives over the sync channel; wait until it is in the local database.
		for (let i = 0; i < 40; i++) {
			if (await db.lists.get(id)) break;
			if (i === 3) void engine.pull();
			await new Promise((r) => setTimeout(r, 150));
		}
		await goto(resolve('/lists/[id]', { id }), { replaceState: true });
	}

	async function join() {
		state_ = 'joining';
		try {
			const { list_id } = await api<{ list_id: string }>('POST', `/api/invites/${token}/accept`);
			await openList(list_id);
		} catch {
			state_ = 'invalid';
		}
	}
</script>

<main
	class="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6"
	data-testid="invite-page"
>
	<h1 class="text-2xl font-bold">{m.invite_page_title()}</h1>
	{#if state_ === 'loading'}
		<p class="text-muted" role="status">{m.loading()}</p>
	{:else if state_ === 'invalid'}
		<p role="alert" data-testid="invite-invalid">{m.invite_invalid()}</p>
		<a class="text-accent underline" href={resolve('/')}>{m.lists_title()}</a>
	{:else if preview}
		<p class="text-lg">{m.invite_from({ inviter: preview.inviter, list: preview.list_name })}</p>
		{#if preview.already_member}<p class="text-muted">{m.invite_already()}</p>{/if}
		<button
			class="min-h-12 rounded-xl bg-accent px-4 text-lg font-semibold text-accent-fg disabled:opacity-60"
			disabled={state_ === 'joining'}
			onclick={join}
			data-testid="invite-join"
		>
			{state_ === 'joining'
				? m.invite_joining()
				: preview.already_member
					? m.invite_open()
					: m.invite_join()}
		</button>
	{/if}
</main>
