/** Online-only REST calls (sharing, history). Everything else goes through the sync outbox. */
export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string
	) {
		super(code);
	}
}

export async function api<T>(method: string, url: string, body?: unknown): Promise<T> {
	let res: Response;
	try {
		res = await fetch(url, {
			method,
			credentials: 'same-origin',
			headers: { 'Content-Type': 'application/json', 'X-Shoppy': '1' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch {
		throw new ApiError(0, 'offline');
	}
	if (!res.ok) {
		let code = 'error';
		try {
			code = ((await res.json()) as { detail?: string }).detail ?? code;
		} catch {
			/* not JSON */
		}
		throw new ApiError(res.status, typeof code === 'string' ? code : 'error');
	}
	return (await res.json()) as T;
}

export interface PublicUser {
	id: string;
	username: string;
	display_name: string;
	avatar_color: string;
}
export interface InviteInfo {
	id: string;
	token: string;
	expires_at: string;
	max_uses: number;
	uses: number;
}
export interface HistoryEvent {
	id: string;
	item_id: string | null;
	item_name: string | null;
	user_id: string;
	type: string;
	payload: Record<string, unknown> | null;
	created_at: string;
}
