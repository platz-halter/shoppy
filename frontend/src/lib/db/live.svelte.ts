import { liveQuery } from 'dexie';

/**
 * Reactive Dexie query. `deps` is read inside the effect (so changes to $state it touches re-run the
 * query); `query` then runs as a liveQuery and updates `current` whenever the underlying tables change.
 */
export function live<D, T>(deps: () => D, query: (d: D) => Promise<T> | T, initial: T) {
	let value = $state<T>(initial);
	$effect(() => {
		const d = deps();
		const sub = liveQuery(() => query(d)).subscribe({
			next: (v) => (value = v),
			error: (e) => console.error('liveQuery failed', e)
		});
		return () => sub.unsubscribe();
	});
	return {
		get current(): T {
			return value;
		}
	};
}
