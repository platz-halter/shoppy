<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { sessionExpired = false }: { sessionExpired?: boolean } = $props();
	let mode = $state<'dev' | 'oidc' | null>(null);
	let devUsers = $state<{ username: string; display_name: string }[]>([]);
	const errorKey = new URLSearchParams(location.search).get('auth_error');
	const errors: Record<string, () => string> = {
		state: () => m.login_error_state(),
		denied: () => m.login_error_denied(),
		provider: () => m.login_error_provider()
	};
	const next = () => {
		const url = new URL(location.href);
		url.searchParams.delete('auth_error'); // do not carry a previous failure into the retry
		return encodeURIComponent(url.pathname + url.search);
	};

	onMount(async () => {
		try {
			mode = ((await (await fetch('/api/auth/config')).json()) as { mode: 'dev' | 'oidc' }).mode;
			if (mode === 'dev')
				devUsers = (await (await fetch('/api/auth/dev-users')).json()) as typeof devUsers;
		} catch {
			mode = 'oidc';
		}
	});
</script>

<main class="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
	<h1 class="text-3xl font-bold">{m.login_title()}</h1>
	<p class="text-muted">{m.login_subtitle()}</p>
	{#if errorKey}<p class="rounded-lg bg-surface-2 p-3" role="alert" data-testid="login-error">
			{(errors[errorKey] ?? errors.provider)()}
		</p>{/if}
	{#if sessionExpired}<p class="rounded-lg bg-surface-2 p-3" data-testid="session-expired">
			{m.session_expired()}
		</p>{/if}

	{#if mode === 'dev'}
		<p class="text-sm text-muted">{m.login_dev_hint()}</p>
		<div class="flex flex-col gap-2">
			{#each devUsers as u (u.username)}
				<button
					class="min-h-12 rounded-xl bg-accent px-4 text-lg font-semibold text-accent-fg"
					data-testid={`login-${u.username}`}
					onclick={() => location.assign(`/api/auth/dev-login?user=${u.username}&next=${next()}`)}
				>
					{u.display_name}
				</button>
			{/each}
		</div>
	{:else if mode === 'oidc'}
		<button
			class="min-h-12 rounded-xl bg-accent px-4 text-lg font-semibold text-accent-fg"
			data-testid="login-oidc"
			onclick={() => location.assign(`/api/auth/login?next=${next()}`)}
		>
			{m.login_oidc()}
		</button>
	{/if}
</main>
