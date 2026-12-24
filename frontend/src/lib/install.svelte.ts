/**
 * "Install the app" state. Android/Chromium offers a native prompt through `beforeinstallprompt`
 * (captured early by an inline script in app.html, because it can fire before the app mounts).
 * iOS has no such event, so we show the manual steps instead.
 */

export interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type Platform = 'ios' | 'android' | 'desktop';

export const DISMISS_KEY = 'shoppy-install-dismissed';
export const DISMISS_MS = 30 * 24 * 3600 * 1000;

export function detectPlatform(ua: string, platform: string, touchPoints: number): Platform {
	if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
	// iPadOS 13+ reports itself as a Mac, but a Mac has no touch screen.
	if (platform === 'MacIntel' && touchPoints > 1) return 'ios';
	if (/Android/.test(ua)) return 'android';
	return 'desktop';
}

/** Firefox on Android never has a native prompt: it needs the manual steps right away. */
export const needsManualSteps = (ua: string) => /Firefox/.test(ua);

export interface BannerInput {
	standalone: boolean;
	installed: boolean;
	dismissed: boolean;
	hasItems: boolean;
	platform: Platform;
	canPrompt: boolean;
	manualAndroid: boolean;
}

/** Whether to advertise the install: never inside the app, never right after a dismissal. */
export function shouldShowBanner(s: BannerInput): boolean {
	if (s.standalone || s.installed || s.dismissed || !s.hasItems) return false;
	if (s.canPrompt) return true; // native prompt available (Android, desktop Chromium)
	if (s.platform === 'ios') return true;
	return s.platform === 'android' && s.manualAndroid;
}

/**
 * Settings entry: same rules, without the dismissal and the "has items" condition. Android always
 * gets one (native prompt or manual steps): some browsers never send the install event, and then
 * this is the only way to find out how to install.
 */
export function canOfferInstall(s: BannerInput): boolean {
	if (s.standalone || s.installed) return false;
	if (s.platform === 'android') return true;
	return shouldShowBanner({ ...s, dismissed: false, hasItems: true });
}

/** How long to wait for the browser's install event before falling back to manual steps. */
export const PROMPT_WAIT_MS = 4000;

declare global {
	interface Window {
		__shoppyInstall?: BeforeInstallPromptEvent;
	}
}

class Install {
	standalone = $state(false);
	installed = $state(false);
	platform = $state<Platform>('desktop');
	manualAndroid = $state(false);
	event = $state<BeforeInstallPromptEvent | null>(null);
	dismissedAt = $state<number | null>(null);
	private started = false;

	get canPrompt() {
		return this.event !== null;
	}
	get dismissed() {
		return this.dismissedAt !== null && Date.now() - this.dismissedAt < DISMISS_MS;
	}
	input(hasItems: boolean): BannerInput {
		return {
			standalone: this.standalone,
			installed: this.installed,
			dismissed: this.dismissed,
			hasItems,
			platform: this.platform,
			canPrompt: this.canPrompt,
			manualAndroid: this.manualAndroid
		};
	}

	/** Idempotent: call once at startup. */
	init(): void {
		if (this.started || typeof window === 'undefined') return;
		this.started = true;
		const ua = navigator.userAgent;
		this.platform = detectPlatform(ua, navigator.platform, navigator.maxTouchPoints);
		this.manualAndroid = needsManualSteps(ua);
		const mq = matchMedia('(display-mode: standalone)');
		const readStandalone = () =>
			(this.standalone =
				mq.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
		readStandalone();
		mq.addEventListener('change', readStandalone);
		try {
			const t = Number(localStorage.getItem(DISMISS_KEY));
			this.dismissedAt = t > 0 ? t : null;
		} catch {
			/* storage blocked */
		}
		this.event = window.__shoppyInstall ?? null;
		window.addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault();
			this.event = e as BeforeInstallPromptEvent;
		});
		// Chrome decides itself when to send the event (and Brave and others may never send it).
		// Without one on Android, offer the manual steps instead of nothing.
		if (this.platform === 'android') {
			setTimeout(() => {
				if (!this.event) this.manualAndroid = true;
			}, PROMPT_WAIT_MS);
		}
		window.addEventListener('appinstalled', () => {
			this.installed = true;
			this.event = null;
		});
	}

	async prompt(): Promise<void> {
		const e = this.event;
		if (!e) return;
		this.event = null; // an event can only be used once
		window.__shoppyInstall = undefined;
		await e.prompt();
		const { outcome } = await e.userChoice;
		if (outcome === 'dismissed') this.dismiss();
	}

	dismiss(): void {
		this.dismissedAt = Date.now();
		try {
			localStorage.setItem(DISMISS_KEY, String(this.dismissedAt));
		} catch {
			/* ignore */
		}
	}
}

export const install = new Install();
