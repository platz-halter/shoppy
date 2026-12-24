/**
 * Dialogs and sheets are history entries (SvelteKit shallow routing), so the browser or Android
 * back button closes the topmost one instead of leaving the page. The state lives in
 * `page.state` (see App.PageState in app.d.ts); closing always goes through history.back().
 */
import { pushState } from '$app/navigation';
import { page } from '$app/state';

export type Layer = keyof App.PageState;

export function openLayer<K extends Layer>(key: K, value: NonNullable<App.PageState[K]>): void {
	void pushState('', { ...page.state, [key]: value });
}

// page.state only changes after the popstate event, so a quick second close (X, then Esc) must not
// go back twice and leave the page.
let pendingBack = false;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => (pendingBack = false));

export function closeLayer(key: Layer): void {
	if (page.state[key] === undefined || pendingBack) return;
	pendingBack = true;
	setTimeout(() => (pendingBack = false), 500); // safety net if no popstate arrives
	history.back();
}
