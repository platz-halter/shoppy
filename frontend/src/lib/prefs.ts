/**
 * Language and theme preferences.
 *
 * The device decides first: a choice is written to localStorage and applied immediately, then sent
 * to the server (PATCH /api/me) when possible. On a device without a local choice the server value
 * is applied once, so a new phone picks up what you chose elsewhere.
 */
import { api } from '#lib/api.js';
import { getLocale, setLocale } from '#lib/paraglide/runtime.js';

export type Theme = 'system' | 'light' | 'dark';
export type Locale = 'de' | 'en';

export const THEME_KEY = 'shoppy-theme';
/** Set once the language was chosen explicitly (here or from the server); see app.html. */
export const LANG_KEY = 'shoppy-lang-chosen';
// The browser's address/status bar matches the app bar (the --surface token), not the brand purple.
const THEME_COLOR = { light: '#ffffff', dark: '#1d1a24' } as const;

function stored(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function getTheme(): Theme {
	const t = stored(THEME_KEY);
	return t === 'light' || t === 'dark' ? t : 'system';
}

/** Set the attribute the CSS tokens react to; "system" removes it so the OS decides. */
export function applyTheme(theme: Theme): void {
	const root = document.documentElement;
	if (theme === 'system') delete root.dataset.theme;
	else root.dataset.theme = theme;
	const dark =
		theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
	document
		.querySelector('meta[name="theme-color"]')
		?.setAttribute('content', dark ? THEME_COLOR.dark : THEME_COLOR.light);
}

/** With theme "system", the bar colour must follow the OS switching between light and dark. */
export function watchSystemTheme(): void {
	matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
		if (getTheme() === 'system') applyTheme('system');
	});
}

async function sync(body: { theme?: Theme; locale?: Locale }): Promise<void> {
	try {
		await api('PATCH', '/api/me', body);
	} catch {
		/* offline: the local choice still holds */
	}
}

export async function chooseTheme(theme: Theme): Promise<void> {
	try {
		// "system" is a choice too: without a stored value the server's (possibly stale) value wins.
		localStorage.setItem(THEME_KEY, theme);
	} catch {
		/* storage blocked: applies for this session only */
	}
	applyTheme(theme);
	await sync({ theme });
}

export async function chooseLocale(locale: Locale): Promise<void> {
	if (locale === getLocale()) {
		markChosen(locale);
		return;
	}
	markChosen(locale);
	// setLocale reloads the page, which would cancel a request still in flight: send it first,
	// but never make the user wait long for a slow server.
	await Promise.race([sync({ locale }), new Promise((r) => setTimeout(r, 1500))]);
	void setLocale(locale);
}

function markChosen(locale: Locale): void {
	try {
		localStorage.setItem(LANG_KEY, locale);
	} catch {
		/* ignore */
	}
}

export function syncDocumentLang(): void {
	document.documentElement.lang = getLocale();
}

/** Apply server-side preferences on devices that have no local choice yet. Safe to call repeatedly. */
export function applyServerPrefs(me: { locale: Locale; theme: Theme }): void {
	if (stored(THEME_KEY) === null && me.theme !== 'system') {
		try {
			localStorage.setItem(THEME_KEY, me.theme);
		} catch {
			/* ignore */
		}
		applyTheme(me.theme);
	}
	// Paraglide always stores a resolved locale, so it cannot tell "chosen" from "default": use our
	// marker. Once set (here or by chooseLocale) this cannot loop.
	if (stored(LANG_KEY) === null) {
		markChosen(me.locale);
		if (me.locale !== getLocale()) void setLocale(me.locale);
	}
}
