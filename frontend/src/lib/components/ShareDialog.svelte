<script lang="ts">
	import { onMount } from 'svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { db, engine } from '#lib/sync/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { api, ApiError, type InviteInfo, type PublicUser } from '#lib/api.js';
	import { showToast } from '#lib/toast.js';
	import { relTime } from '#lib/time.js';
	import { Copy, Link, Share2, Trash2, UserPlus, X } from '@lucide/svelte';

	let { listId, onClose }: { listId: string; onClose: () => void } = $props();
	const sync = engine.store;

	const members = live(
		() => listId,
		async (id) =>
			(await db.members.where('list_id').equals(id).toArray()).filter((x) => !x.deleted_at),
		[]
	);
	const users = live(
		() => null,
		() => db.users.toArray(),
		[]
	);
	const userMap = $derived(new Map(users.current.map((u) => [u.id, u])));
	const myRole = $derived(members.current.find((x) => x.user_id === $sync.me?.id)?.role);
	const isMe = (id: string) => id === $sync.me?.id;
	const isOwner = $derived(myRole === 'owner');

	let query = $state('');
	let results = $state<PublicUser[] | null>(null);
	let invites = $state<InviteInfo[]>([]);
	let inviteUrl = $state<string | null>(null);
	let confirmLeave = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function fail(e: unknown) {
		if (e instanceof ApiError && e.status === 0) showToast(m.share_needs_online());
		else if (e instanceof ApiError && e.code === 'last_owner') showToast(m.last_owner());
		else showToast(m.share_failed());
	}

	async function loadInvites() {
		try {
			invites = await api<InviteInfo[]>('GET', `/api/lists/${listId}/invites`);
		} catch {
			invites = [];
		}
	}
	onMount(() => {
		if (isOwner) void loadInvites();
	});
	$effect(() => {
		if (isOwner) void loadInvites();
	});

	function onSearch() {
		clearTimeout(timer);
		const q = query.trim();
		if (!q) {
			results = null;
			return;
		}
		timer = setTimeout(() => void search(q), 200);
	}
	async function search(q: string) {
		{
			try {
				const found = await api<PublicUser[]>('GET', `/api/users?q=${encodeURIComponent(q)}`);
				const inList = new Set(members.current.map((x) => x.user_id));
				results = found.filter((u) => !inList.has(u.id));
			} catch (e) {
				fail(e);
			}
		}
	}

	async function addUser(u: PublicUser) {
		try {
			await api('POST', `/api/lists/${listId}/members`, { user_id: u.id });
			query = '';
			results = null;
		} catch (e) {
			fail(e);
		}
	}
	async function setRole(userId: string, role: 'owner' | 'editor') {
		try {
			await api('PATCH', `/api/lists/${listId}/members/${userId}`, { role });
		} catch (e) {
			fail(e);
		}
	}
	async function remove(userId: string) {
		try {
			await api('DELETE', `/api/lists/${listId}/members/${userId}`);
			if (userId === $sync.me?.id) onClose();
		} catch (e) {
			fail(e);
		}
	}
	async function createInvite() {
		try {
			const inv = await api<InviteInfo>('POST', `/api/lists/${listId}/invites`, {});
			inviteUrl = `${location.origin}/invite/${inv.token}`;
			await loadInvites();
		} catch (e) {
			fail(e);
		}
	}
	async function revoke(id: string) {
		try {
			await api('DELETE', `/api/lists/${listId}/invites/${id}`);
			invites = invites.filter((i) => i.id !== id);
			inviteUrl = null;
		} catch (e) {
			fail(e);
		}
	}
	async function copy(url: string) {
		try {
			await navigator.clipboard.writeText(url);
			showToast(m.invite_copied());
		} catch {
			showToast(url, { ms: 15000 }); // clipboard blocked (e.g. plain http): show it to copy by hand
		}
	}
	const canShare = typeof navigator !== 'undefined' && 'share' in navigator;

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') onClose();
	}
	const roleLabel = (r: string) => (r === 'owner' ? m.role_owner() : m.role_editor());
</script>

<svelte:window {onkeydown} />

<div
	class="fixed inset-0 z-40 flex items-end justify-center bg-overlay md:items-center"
	role="presentation"
	onpointerdown={(e) => e.target === e.currentTarget && onClose()}
>
	<div
		class="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-surface p-4 shadow-2xl md:rounded-2xl"
		role="dialog"
		aria-modal="true"
		aria-label={m.share_title()}
		data-testid="share-dialog"
	>
		<div class="flex items-center gap-2">
			<h2 class="min-w-0 flex-1 text-xl font-bold">{m.share_title()}</h2>
			<button
				class="grid size-11 place-items-center rounded-lg"
				onclick={onClose}
				aria-label={m.close()}
			>
				<X size={24} />
			</button>
		</div>

		<h3 class="mt-3 text-sm font-semibold tracking-wide text-muted uppercase">{m.members()}</h3>
		<ul class="mt-1 divide-y divide-line" data-testid="member-list">
			{#each members.current as mem (mem.user_id)}
				<li
					class="flex flex-wrap items-center gap-2 py-2"
					data-testid="member"
					data-user={userMap.get(mem.user_id)?.username}
				>
					<span
						class="grid size-9 shrink-0 place-items-center rounded-full font-bold text-white"
						style="background:{userMap.get(mem.user_id)?.avatar_color ?? '#888'}"
						aria-hidden="true"
					>
						{(userMap.get(mem.user_id)?.display_name ?? '?').slice(0, 1).toUpperCase()}
					</span>
					<span class="min-w-0 flex-1">
						<span class="font-medium">{userMap.get(mem.user_id)?.display_name ?? '?'}</span>
						{#if isMe(mem.user_id)}<span class="text-muted"> ({m.you()})</span>{/if}
						<span class="block text-sm text-muted">{roleLabel(mem.role)}</span>
					</span>
					{#if isOwner && !isMe(mem.user_id)}
						<button
							class="min-h-10 rounded-lg border border-line px-3 text-sm"
							onclick={() => setRole(mem.user_id, mem.role === 'owner' ? 'editor' : 'owner')}
							data-testid="toggle-role"
						>
							{mem.role === 'owner' ? m.make_editor() : m.make_owner()}
						</button>
					{/if}
					{#if isOwner && !isMe(mem.user_id)}
						<button
							class="grid size-10 place-items-center rounded-lg text-danger"
							onclick={() => remove(mem.user_id)}
							aria-label={`${m.remove_member()}: ${userMap.get(mem.user_id)?.display_name ?? ''}`}
							data-testid="remove-member"
						>
							<Trash2 size={20} />
						</button>
					{/if}
				</li>
			{/each}
		</ul>

		{#if myRole}
			{#if confirmLeave}
				<p class="mt-2 text-sm">{m.leave_confirm()}</p>
				<div class="mt-2 flex gap-2">
					<button
						class="flex-1 rounded-lg bg-danger px-3 py-2.5 font-semibold text-bg"
						onclick={() => $sync.me && remove($sync.me.id)}
						data-testid="confirm-leave"
					>
						{m.leave_list()}
					</button>
					<button
						class="flex-1 rounded-lg border border-line px-3 py-2.5"
						onclick={() => (confirmLeave = false)}
					>
						{m.cancel()}
					</button>
				</div>
			{:else}
				<button
					class="mt-2 min-h-10 rounded-lg px-3 text-sm text-danger underline"
					onclick={() => (confirmLeave = true)}
					data-testid="leave-list"
				>
					{m.leave_list()}
				</button>
			{/if}
		{/if}

		{#if isOwner}
			<h3
				class="mt-5 flex items-center gap-1.5 text-sm font-semibold tracking-wide text-muted uppercase"
			>
				<UserPlus size={16} />{m.add_person()}
			</h3>
			<input
				class="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2.5"
				placeholder={m.search_users()}
				aria-label={m.search_users()}
				bind:value={query}
				oninput={onSearch}
				data-testid="user-search"
			/>
			{#if results !== null}
				{#if results.length === 0}
					<p class="mt-2 text-sm text-muted">{m.no_users_found()}</p>
				{:else}
					<ul class="mt-1">
						{#each results as u (u.id)}
							<li>
								<button
									class="flex min-h-12 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-surface-2"
									onclick={() => addUser(u)}
									data-testid="user-result"
								>
									<span
										class="grid size-8 place-items-center rounded-full text-sm font-bold text-white"
										style="background:{u.avatar_color}"
										aria-hidden="true"
									>
										{u.display_name.slice(0, 1).toUpperCase()}
									</span>
									{u.display_name}
								</button>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}

			<h3
				class="mt-5 flex items-center gap-1.5 text-sm font-semibold tracking-wide text-muted uppercase"
			>
				<Link size={16} />{m.invite_link()}
			</h3>
			<p class="mt-1 text-sm text-muted">{m.invite_hint()}</p>
			<button
				class="mt-2 min-h-11 rounded-xl bg-accent px-4 font-semibold text-accent-fg"
				onclick={createInvite}
				data-testid="invite-create"
			>
				{m.invite_create()}
			</button>
			{#if inviteUrl}
				<div class="mt-2 rounded-lg bg-surface-2 p-3">
					<input
						class="w-full bg-transparent text-sm"
						readonly
						value={inviteUrl}
						aria-label={m.invite_link()}
						onfocus={(e) => e.currentTarget.select()}
						data-testid="invite-url"
					/>
					<div class="mt-2 flex gap-2">
						<button
							class="flex min-h-10 items-center gap-1.5 rounded-lg border border-line px-3"
							onclick={() => copy(inviteUrl!)}
						>
							<Copy size={16} />{m.invite_copy()}
						</button>
						{#if canShare}
							<button
								class="flex min-h-10 items-center gap-1.5 rounded-lg border border-line px-3"
								onclick={() =>
									navigator.share({ url: inviteUrl!, title: m.app_name() }).catch(() => {})}
							>
								<Share2 size={16} />{m.invite_share()}
							</button>
						{/if}
					</div>
				</div>
			{/if}
			{#if invites.length}
				<ul class="mt-2 divide-y divide-line" data-testid="invite-list">
					{#each invites as inv (inv.id)}
						<li class="flex items-center gap-2 py-2 text-sm">
							<span class="min-w-0 flex-1 text-muted">
								{m.invite_expires({ when: relTime(inv.expires_at) })}
							</span>
							<button
								class="min-h-10 rounded-lg px-3 text-danger underline"
								onclick={() => revoke(inv.id)}
								data-testid="invite-revoke"
							>
								{m.invite_revoke()}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		{/if}
	</div>
</div>
