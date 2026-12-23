import { writable } from 'svelte/store';

export interface Toast {
	id: number;
	text: string;
	actionLabel?: string;
	onAction?: () => void;
}

export const toasts = writable<Toast[]>([]);
let next = 1;

/** Show a snackbar. An action (e.g. "Rückgängig") keeps it visible a little longer. */
export function showToast(
	text: string,
	opts: { actionLabel?: string; onAction?: () => void; ms?: number } = {}
): number {
	const id = next++;
	toasts.update((t) => [
		...t.slice(-2),
		{ id, text, actionLabel: opts.actionLabel, onAction: opts.onAction }
	]);
	setTimeout(() => dismissToast(id), opts.ms ?? (opts.actionLabel ? 6000 : 4000));
	return id;
}

export const dismissToast = (id: number) => toasts.update((t) => t.filter((x) => x.id !== id));
