/**
 * Photo uploads. A photo is first stored in IndexedDB (`pending_uploads`) so capturing works
 * offline, then uploaded once the item exists on the server (the outbox is empty) and we are
 * online. The client picks the image id, so a retried upload never creates a duplicate.
 */
import { m } from '#lib/paraglide/messages.js';
import { api, ApiError } from '#lib/api.js';
import type { ImageRow } from '#lib/db/types.js';
import { db, engine } from '#lib/sync/index.js';
import { showToast } from '#lib/toast.js';

const MAX_EDGE = 1600;

/** Shrink phone photos before upload (saves mobile data); falls back to the original file. */
export async function downscale(file: Blob): Promise<Blob> {
	try {
		const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
		if (scale === 1 && file.size < 1_500_000) return file;
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(bitmap.width * scale);
		canvas.height = Math.round(bitmap.height * scale);
		canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
		return out ?? file;
	} catch {
		return file; // e.g. a format the browser cannot decode; the server decides
	}
}

export async function queueUpload(itemId: string, listId: string, file: Blob): Promise<void> {
	const blob = await downscale(file);
	await db.pending_uploads.add({
		id: crypto.randomUUID(),
		item_id: itemId,
		list_id: listId,
		blob,
		created_at: new Date().toISOString()
	});
	void flushUploads();
}

const failText = (e: ApiError) =>
	e.code === 'too_many_images'
		? m.photo_too_many()
		: e.code === 'not_an_image'
			? m.photo_invalid()
			: m.photo_failed();

let flushing: Promise<void> | null = null;

/** Upload what is waiting. Safe to call at any time; concurrent calls share one run. */
export function flushUploads(): Promise<void> {
	flushing ??= run().finally(() => (flushing = null));
	return flushing;
}

async function run(): Promise<void> {
	const s = engine.current;
	// Wait for the outbox so the item (and our membership) exist on the server.
	if (!s.online || s.authRequired || s.pending > 0) return;
	for (const up of await db.pending_uploads.orderBy('id').toArray()) {
		const form = new FormData();
		form.append('id', up.id);
		form.append('file', up.blob, 'photo');
		let res: Response;
		try {
			res = await fetch(`/api/items/${up.item_id}/images`, {
				method: 'POST',
				body: form,
				credentials: 'same-origin',
				headers: { 'X-Shoppy': '1' },
				// a swallowed upload would otherwise block the photo queue until the next reload
				signal: AbortSignal.timeout(60_000)
			});
		} catch {
			return; // offline: keep everything, retry later
		}
		if (res.status === 401 || res.status >= 500) return;
		if (res.ok) {
			await db.images.put((await res.json()) as ImageRow);
		} else {
			// 400/404/409/413: retrying cannot help (item gone, not an image, too many, too big).
			const detail = ((await res.json().catch(() => ({}))) as { detail?: string }).detail ?? '';
			showToast(failText(new ApiError(res.status, detail)));
		}
		await db.pending_uploads.delete(up.id);
	}
}

/** Delete a photo: still-queued ones just vanish locally, uploaded ones need the server. */
export async function removePhoto(id: string): Promise<void> {
	if (await db.pending_uploads.get(id)) {
		await db.pending_uploads.delete(id);
		return;
	}
	try {
		await api('DELETE', `/api/images/${id}`);
		await db.images.update(id, { deleted_at: new Date().toISOString() });
	} catch (e) {
		showToast(e instanceof ApiError && e.status === 0 ? m.share_needs_online() : m.photo_failed());
	}
}

/** Start background uploading: whenever we become able to, and on a slow timer as a safety net. */
export function startUploads(): void {
	engine.store.subscribe((s) => {
		if (s.online && s.synced && s.pending === 0) void flushUploads();
	});
	setInterval(() => void flushUploads(), 30_000);
}
