import { describe, expect, it } from 'vitest';
import {
	canOfferInstall,
	detectPlatform,
	shouldShowBanner,
	type BannerInput
} from './install.svelte.js';

const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID =
	'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';

describe('detectPlatform', () => {
	it('recognises iPhone, Android and desktop', () => {
		expect(detectPlatform(IPHONE, 'iPhone', 5)).toBe('ios');
		expect(detectPlatform(ANDROID, 'Linux armv8l', 5)).toBe('android');
		expect(detectPlatform(MAC, 'MacIntel', 0)).toBe('desktop');
	});
	it('treats an iPad that reports as a Mac as iOS', () => {
		expect(detectPlatform(MAC, 'MacIntel', 5)).toBe('ios');
	});
});

const base: BannerInput = {
	standalone: false,
	installed: false,
	dismissed: false,
	hasItems: true,
	platform: 'ios',
	canPrompt: false,
	manualAndroid: false
};

describe('shouldShowBanner', () => {
	it('shows the manual steps on iOS and the native prompt where available', () => {
		expect(shouldShowBanner(base)).toBe(true);
		expect(shouldShowBanner({ ...base, platform: 'android', canPrompt: true })).toBe(true);
		expect(shouldShowBanner({ ...base, platform: 'desktop', canPrompt: true })).toBe(true);
	});
	it('stays away where it cannot help', () => {
		expect(shouldShowBanner({ ...base, platform: 'desktop' })).toBe(false);
		// Android without an event shows nothing until the wait for the event has run out
		expect(shouldShowBanner({ ...base, platform: 'android' })).toBe(false);
		expect(shouldShowBanner({ ...base, platform: 'android', manualAndroid: true })).toBe(true);
	});
	it('never shows inside the app, after install, after a dismissal, or on an empty list', () => {
		expect(shouldShowBanner({ ...base, standalone: true })).toBe(false);
		expect(shouldShowBanner({ ...base, installed: true })).toBe(false);
		expect(shouldShowBanner({ ...base, dismissed: true })).toBe(false);
		expect(shouldShowBanner({ ...base, hasItems: false })).toBe(false);
	});
	it('Android always gets a settings entry, native or manual', () => {
		expect(canOfferInstall({ ...base, platform: 'android' })).toBe(true);
		expect(canOfferInstall({ ...base, platform: 'android', standalone: true })).toBe(false);
		expect(canOfferInstall({ ...base, platform: 'desktop' })).toBe(false);
	});
	it('the settings entry ignores dismissal and list contents', () => {
		expect(canOfferInstall({ ...base, dismissed: true, hasItems: false })).toBe(true);
		expect(canOfferInstall({ ...base, standalone: true })).toBe(false);
	});
});
