<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { getLocale } from '#lib/paraglide/runtime.js';
	import { db, engine } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { canOfferInstall, install } from '#lib/install.svelte.js';
	import InstallHowTo from '#lib/components/InstallHowTo.svelte';
	import { chooseLocale, chooseTheme, getTheme, type Locale, type Theme } from '#lib/prefs.js';
	import { ArrowLeft, LogOut } from '@lucide/svelte';

	const sync = engine.store;
	let theme = $state<Theme>(getTheme());
	const locale = getLocale();
	let version = $state('');
	let confirming = $state(false);
	let busy = $state(false);
	let howto = $state(false);
	const offerInstall = $derived(canOfferInstall(install.input(true)));

	const uploads = live(
		() => null,
		() => db.pending_uploads.count(),
		0
	);
	const unsent = $derived($sync.pending + uploads.current);

	onMount(async () => {
		try {
			version =
				((await (await fetch('/api/auth/config')).json()) as { version?: string }).version ?? '';
		} catch {
			/* offline: the version line is optional */
		}
	});

	const themes: { id: Theme; label: () => string }[] = [
		{ id: 'system', label: () => m.theme_system() },
		{ id: 'light', label: () => m.theme_light() },
		{ id: 'dark', label: () => m.theme_dark() }
	];
	const locales: { id: Locale; label: string }[] = [
		{ id: 'de', label: 'Deutsch' },
		{ id: 'en', label: 'English' }
	];

	function pickTheme(t: Theme) {
		theme = t;
		void chooseTheme(t);
	}

	async function logout() {
		if (unsent > 0 && !confirming) {
			confirming = true;
			return;
		}
		busy = true;
		await engine.signOut(); // the layout then shows the login screen
	}

	const seg = (on: boolean) =>
		`min-h-11 flex-1 rounded-lg px-3 font-medium ${on ? 'bg-accent text-accent-fg' : 'hover:bg-surface-2'}`;
</script>

<header
	class="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-surface px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
>
	<a
		class="grid size-11 place-items-center rounded-lg"
		href={resolve('/')}
		aria-label={m.settings_back()}
		data-testid="settings-back"
	>
		<ArrowLeft size={24} />
	</a>
	<h1 class="min-w-0 flex-1 truncate px-2 text-xl font-bold" data-testid="settings-title">
		{m.settings_title()}
	</h1>
</header>

<main class="mx-auto flex w-full max-w-[720px] flex-col gap-4 px-4 py-4 pb-10">
	<section class="rounded-2xl border border-line bg-surface p-4" data-testid="settings-language">
		<h2 id="set-lang" class="mb-3 font-semibold">{m.settings_language()}</h2>
		<div class="flex gap-1 rounded-xl bg-bg p-1" role="radiogroup" aria-labelledby="set-lang">
			{#each locales as l (l.id)}
				<button
					role="radio"
					aria-checked={locale === l.id}
					class={seg(locale === l.id)}
					onclick={() => void chooseLocale(l.id)}
					data-testid={`lang-${l.id}`}
				>
					{l.label}
				</button>
			{/each}
		</div>
	</section>

	<section class="rounded-2xl border border-line bg-surface p-4" data-testid="settings-theme">
		<h2 id="set-theme" class="mb-3 font-semibold">{m.settings_theme()}</h2>
		<div class="flex gap-1 rounded-xl bg-bg p-1" role="radiogroup" aria-labelledby="set-theme">
			{#each themes as t (t.id)}
				<button
					role="radio"
					aria-checked={theme === t.id}
					class={seg(theme === t.id)}
					onclick={() => pickTheme(t.id)}
					data-testid={`theme-${t.id}`}
				>
					{t.label()}
				</button>
			{/each}
		</div>
	</section>

	{#if offerInstall}
		<section class="rounded-2xl border border-line bg-surface p-4" data-testid="settings-install">
			<h2 class="mb-1 font-semibold">{m.install_settings_title()}</h2>
			<p class="mb-3 text-sm text-muted">{m.install_text()}</p>
			<button
				class="min-h-12 w-full rounded-xl bg-accent px-4 font-semibold text-accent-fg"
				onclick={() => (install.canPrompt ? void install.prompt() : (howto = true))}
				data-testid="settings-install-button"
			>
				{install.canPrompt ? m.install_button() : m.install_howto()}
			</button>
		</section>
	{/if}

	<section class="rounded-2xl border border-line bg-surface p-4" data-testid="settings-account">
		<h2 class="mb-3 font-semibold">{m.settings_account()}</h2>
		{#if $sync.me}
			<div class="mb-1 flex items-center gap-3">
				<span
					class="grid size-11 place-items-center rounded-full text-lg font-semibold text-white"
					style="background:{$sync.me.avatar_color}"
					aria-hidden="true"
				>
					{$sync.me.display_name.slice(0, 1).toUpperCase()}
				</span>
				<div class="min-w-0">
					<p class="truncate text-lg font-medium" data-testid="account-name">
						{$sync.me.display_name}
					</p>
					<p class="truncate text-sm text-muted">@{$sync.me.username}</p>
				</div>
			</div>
		{/if}
		<p class="mb-4 text-sm text-muted">{m.settings_account_hint()}</p>

		{#if confirming}
			<p
				class="mb-3 rounded-lg bg-danger/15 p-3 text-danger"
				role="alert"
				data-testid="logout-confirm"
			>
				{m.logout_pending({ count: unsent })}
			</p>
		{/if}
		<button
			class="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line font-semibold {confirming
				? 'bg-danger text-bg'
				: 'hover:bg-surface-2'}"
			onclick={logout}
			disabled={busy}
			data-testid={confirming ? 'logout-confirm-yes' : 'settings-logout'}
		>
			<LogOut size={20} />
			{confirming ? m.logout_confirm() : m.logout()}
		</button>
		<p class="mt-2 text-sm text-muted">{m.logout_hint()}</p>
	</section>

	<section class="rounded-2xl border border-line bg-surface p-4" data-testid="settings-about">
		<h2 class="mb-2 font-semibold">{m.settings_about()}</h2>
		{#if version}<p class="text-muted" data-testid="settings-version">
				{m.settings_version({ version })}
			</p>{/if}
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
		<a
			class="text-accent underline"
			href="https://github.com/platz-halter/shoppy"
			target="_blank"
			rel="noopener noreferrer"
		>
			{m.settings_source()}
		</a>
	</section>
</main>

{#if howto && install.platform !== 'desktop'}
	<InstallHowTo platform={install.platform} onClose={() => (howto = false)} />
{/if}
