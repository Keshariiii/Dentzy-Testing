'use client';
import { useState, useEffect, useCallback } from 'react';

/**
 * Atomically update multiple URL search parameters in a single history entry
 * and notify all mounted useDashboardUrlState hooks via a popstate event.
 *
 * @param {Record<string, string | number | null | undefined>} [paramUpdates={}]
 * @param {{ replace?: boolean }} [options={}]
 */
export function navigateUrlParams(paramUpdates = {}, { replace = false } = {}) {
  if (typeof window === 'undefined') return;

  try {
    const url = new URL(window.location.href);
    for (const [key, val] of Object.entries(paramUpdates)) {
      if (val !== null && val !== undefined && val !== '') {
        url.searchParams.set(key, String(val));
      } else {
        url.searchParams.delete(key);
      }
    }

    const nextUrl = url.pathname + url.search;
    if (nextUrl === window.location.pathname + window.location.search) return;

    window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', nextUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
  } catch {
    // Graceful fallback
  }
}

/**
 * useDashboardUrlState
 * 
 * Synchronizes dashboard tabs/views with URL search parameters and browser history.
 * When the user switches tabs, a new history state is pushed.
 * When the user hits the browser back button or mobile swipe back,
 * it seamlessly returns to the previous tab instead of exiting the application.
 * 
 * Fully compatible with Next.js static exports (output: 'export').
 * 
 * @param {string} paramKey - The URL query param key (e.g. 'view', 'subview', 'tab')
 * @param {string} defaultValue - Fallback value if query param is not present
 * @returns {[string, (val: string, options?: { replace?: boolean }) => void]}
 */
export function useDashboardUrlState(paramKey, defaultValue) {
  // Read initial value safely on client
  const getParamFromUrl = useCallback(() => {
    if (typeof window === 'undefined') return defaultValue;
    const params = new URLSearchParams(window.location.search);
    const val = params.get(paramKey);
    return val !== null && val !== '' ? val : defaultValue;
  }, [paramKey, defaultValue]);

  const [value, setValue] = useState(defaultValue);

  // Sync on mount
  useEffect(() => {
    const initial = getParamFromUrl();
    setValue((prev) => (initial !== prev ? initial : prev));
  }, [getParamFromUrl]);

  // Listen to popstate (back/forward navigation)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePopState = () => {
      const currentParam = getParamFromUrl();
      setValue(currentParam);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [getParamFromUrl]);

  // Setter that updates URL and history stack
  const updateValue = useCallback((newValue, options = {}) => {
    setValue(newValue);

    if (typeof window === 'undefined') return;

    try {
      const url = new URL(window.location.href);
      if (newValue && newValue !== defaultValue) {
        url.searchParams.set(paramKey, newValue);
      } else {
        url.searchParams.delete(paramKey);
      }

      if (options.replace) {
        window.history.replaceState(window.history.state, '', url.pathname + url.search);
      } else {
        // Only push if the URL actually changed to prevent duplicate entries
        if (url.pathname + url.search !== window.location.pathname + window.location.search) {
          window.history.pushState(window.history.state, '', url.pathname + url.search);
        }
      }
    } catch (err) {
      // Graceful fallback
    }
  }, [paramKey, defaultValue]);

  return [value, updateValue];
}

export default useDashboardUrlState;
