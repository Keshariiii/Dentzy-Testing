import { useEffect } from 'react';

/**
 * useGlobalHaptics — Global Event Delegation Hook for Mobile Haptic Feedback.
 *
 * Triggers a subtle haptic vibration on intentional click activation of interactive
 * controls on touch-capable devices supporting navigator.vibrate.
 *
 * Features:
 *  - Touch device & Vibration API capability check (skips setup on desktop / unsupported browsers)
 *  - Global event delegation via `click` (never `pointerdown`, so scroll gestures never vibrate)
 *  - Respects `navigator.userActivation.hasBeenActive` to prevent Chrome intervention warnings
 *  - 100ms throttle to prevent rapid-fire vibrations
 *  - Respects `localStorage.isHapticsEnabled` user preference (default: enabled)
 */
export function useGlobalHaptics(options = {}) {
  const { duration = 7, throttleMs = 100 } = options;

  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    if (typeof navigator.vibrate !== 'function') return;

    const isTouchDevice =
      'ontouchstart' in window ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 0);

    if (!isTouchDevice) return;

    let lastTriggerTime = 0;

    const INTERACTIVE_SELECTOR =
      'button, [role="switch"], [role="button"], .m-role-tab';

    const handleClick = (event) => {
      if (navigator?.userActivation?.hasBeenActive === false) return;

      try {
        if (typeof localStorage !== 'undefined' && localStorage.getItem('isHapticsEnabled') === 'false') return;
      } catch (_) {}

      const target = event.target;
      if (!target || !(target instanceof Element)) return;

      const interactiveElement = target.closest(INTERACTIVE_SELECTOR);
      if (!interactiveElement) return;
      if (interactiveElement.hasAttribute('disabled') || interactiveElement.getAttribute('aria-disabled') === 'true') {
        return;
      }

      const now = Date.now();
      if (now - lastTriggerTime < throttleMs) return;

      lastTriggerTime = now;

      try {
        navigator.vibrate(duration);
      } catch (_) {
        // Silently swallow browser security / permission errors
      }
    };

    window.addEventListener('click', handleClick, { capture: true, passive: true });

    return () => {
      window.removeEventListener('click', handleClick, { capture: true });
    };
  }, [duration, throttleMs]);
}
