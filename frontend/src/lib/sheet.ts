/**
 * Bottom-sheet gestures: drag down to close, and no browser pull-to-refresh while a sheet is open.
 *
 * Touch events (not pointer events) on purpose: with `touch-action: pan-y` the browser takes over
 * a vertical pan and cancels pointer events, but a non-passive `touchmove` can still claim the
 * gesture with preventDefault(). Mouse input is ignored: desktop has the backdrop, X and Esc.
 */

const CLOSE_DISTANCE = 120; // px dragged down
const CLOSE_VELOCITY = 0.6; // px/ms for a quick flick
const INTERACTIVE = 'input, textarea, select, button, a, summary, [contenteditable]';

export const motionMs = (ms = 200) =>
	typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
		? 0
		: ms;

// Chrome's pull-to-refresh follows the root element's overscroll-behavior.
let locks = 0;
function lockOverscroll() {
	if (locks++ === 0) document.documentElement.style.overscrollBehaviorY = 'none';
}
function unlockOverscroll() {
	if (--locks === 0) document.documentElement.style.removeProperty('overscroll-behavior-y');
}

/** Attach with `{@attach dismissable({ onClose })}` on the sheet panel (its parent is the overlay). */
export const dismissable =
	(current: { onClose: () => void }) =>
	(node: HTMLElement): (() => void) => {
		const overlay = node.parentElement;
		lockOverscroll();

		let tracking = false;
		let dragging = false;
		let fromHandle = false;
		let startX = 0;
		let startY = 0;
		let samples: { y: number; t: number }[] = [];
		let dy = 0;

		const phone = () => window.innerWidth < 768; // from md up the sheet is a centered dialog

		function shade(progress: number) {
			if (!overlay) return;
			overlay.style.backgroundColor =
				progress === 0
					? ''
					: `color-mix(in srgb, var(--overlay) ${Math.round((1 - progress) * 100)}%, transparent)`;
		}

		function snapBack() {
			node.style.transition = 'transform 200ms ease-out';
			node.style.transform = '';
			shade(0);
			setTimeout(() => (node.style.transition = ''), 220);
		}

		function onStart(e: TouchEvent) {
			tracking = dragging = false;
			if (e.touches.length !== 1 || !phone()) return;
			const target = e.target as Element;
			fromHandle = !!target.closest('[data-sheet-handle]');
			// From the content only when it is scrolled to the top, and never from controls.
			if (!fromHandle && (node.scrollTop > 0 || target.closest(INTERACTIVE))) return;
			tracking = true;
			startX = e.touches[0].clientX;
			startY = e.touches[0].clientY;
			samples = [{ y: startY, t: e.timeStamp }];
			dy = 0;
		}

		function onMove(e: TouchEvent) {
			if (!tracking) return;
			const t = e.touches[0];
			const delta = t.clientY - startY;
			if (!dragging) {
				if (Math.abs(delta) < 6 && Math.abs(t.clientX - startX) < 6) return;
				// Upward or sideways: not ours, let the content scroll.
				if (delta <= 0 || Math.abs(t.clientX - startX) > Math.abs(delta))
					return void (tracking = false);
				if (!fromHandle && node.scrollTop > 0) return void (tracking = false);
				dragging = true;
				node.style.transition = 'none';
			}
			if (e.cancelable) e.preventDefault(); // no scrolling, no pull-to-refresh
			dy = Math.max(0, delta);
			node.style.transform = `translateY(${dy}px)`;
			shade(Math.min(1, dy / Math.max(1, node.offsetHeight)));
			samples.push({ y: t.clientY, t: e.timeStamp });
			samples = samples.filter((p) => e.timeStamp - p.t <= 100); // only the last ~100 ms count
		}

		function onEnd(e: TouchEvent) {
			const wasDragging = dragging;
			tracking = dragging = false;
			if (!wasDragging) return;
			const first = samples[0];
			const last = samples[samples.length - 1];
			// px/ms over the last moments of the gesture (at least 1 ms, events can share a timestamp)
			const velocity = first && last ? (last.y - first.y) / Math.max(1, last.t - first.t) : 0;
			const close =
				e.type !== 'touchcancel' && (dy > CLOSE_DISTANCE || (velocity > CLOSE_VELOCITY && dy > 20));
			if (close) {
				current.onClose(); // the closing transition carries on from the dragged position
				setTimeout(() => node.isConnected && snapBack(), 800); // if the owner refused to close
			} else snapBack();
		}

		node.addEventListener('touchstart', onStart, { passive: true });
		node.addEventListener('touchmove', onMove, { passive: false });
		node.addEventListener('touchend', onEnd);
		node.addEventListener('touchcancel', onEnd);

		return () => {
			node.removeEventListener('touchstart', onStart);
			node.removeEventListener('touchmove', onMove);
			node.removeEventListener('touchend', onEnd);
			node.removeEventListener('touchcancel', onEnd);
			unlockOverscroll();
		};
	};
