import { ShoppyDB } from '../db/schema';
import { m } from '#lib/paraglide/messages.js';
import { showToast } from '../toast';
import { SyncEngine } from './engine';

/** App-wide singletons. The app is a client-only SPA, so creating them at import time is safe. */
export const db = new ShoppyDB();

const errorText = (code: string): string =>
	code === 'name_exists'
		? m.error_name_exists()
		: code === 'forbidden' || code === 'not_found'
			? m.error_no_permission()
			: m.error_generic();

export const engine = new SyncEngine({
	db,
	onRejected: (rejections) => {
		for (const r of rejections) showToast(errorText(r.error));
	}
});
