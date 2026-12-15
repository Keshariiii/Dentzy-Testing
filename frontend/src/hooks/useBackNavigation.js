'use client';
import { useEffect, useRef, useCallback, useState } from 'react';

/**
 * useBackNavigation — Dentzy Global Modal Stack & History Management
 * 
 * Traps hardware back / browser popstate / mobile swipe back to dismiss ONLY the topmost
 * modal in the stack. Programmatic closes (X button, Cancel button, ESC) unwind history
 * safely without leaking popstate events to parent modals.
 */

// Module-level singleton stack tracking active modals
const modalStack = [];
let popPromiseChain = Promise.resolve();
let isProgrammaticPopInFlight = false;
let prevBodyOverflow = '';
let isGlobalListenerAttached = false;

function teardownGlobalListeners() {
  if (typeof window === 'undefined') return;
  window.removeEventListener('popstate', handleGlobalPopstate);
  window.removeEventListener('keydown', handleGlobalKeydown);
  isGlobalListenerAttached = false;
}

function setupGlobalListeners() {
  if (typeof window === 'undefined' || isGlobalListenerAttached) return;
  window.addEventListener('popstate', handleGlobalPopstate);
  window.addEventListener('keydown', handleGlobalKeydown);
  isGlobalListenerAttached = true;
}

function syncStackEmptyCleanup() {
  if (modalStack.length === 0) {
    if (typeof document !== 'undefined' && prevBodyOverflow !== undefined) {
      document.body.style.overflow = prevBodyOverflow;
    }
    teardownGlobalListeners();
  }
}

function runSingleProgrammaticPop() {
  if (typeof window === 'undefined') return Promise.resolve();

  return new Promise((resolve) => {
    let settled = false;
    let timerId = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      window.removeEventListener('popstate', onPopstate);
      isProgrammaticPopInFlight = false;
      resolve();
    };

    const onPopstate = () => {
      finish();
    };

    isProgrammaticPopInFlight = true;
    window.addEventListener('popstate', onPopstate);
    timerId = setTimeout(finish, 250);

    try {
      window.history.back();
    } catch {
      finish();
    }
  });
}

/**
 * Serializes programmatic window.history.back() calls so nested modals closing
 * synchronously wait for each popstate (with a 250ms guard) before issuing the next pop.
 */
export function enqueueProgrammaticPop() {
  if (typeof window === 'undefined') return Promise.resolve();
  popPromiseChain = popPromiseChain
    .catch(() => {})
    .then(() => runSingleProgrammaticPop());
  return popPromiseChain;
}

function removeModalEntry(instanceId, isHistoryPushedRef) {
  const idx = modalStack.findIndex(m => m.id === instanceId);
  if (idx !== -1) {
    const [entry] = modalStack.splice(idx, 1);
    if (entry && !entry.historyConsumed && isHistoryPushedRef.current) {
      entry.historyConsumed = true;
      isHistoryPushedRef.current = false;
      enqueueProgrammaticPop();
    }
  }
  syncStackEmptyCleanup();
}

function handleGlobalPopstate() {
  if (isProgrammaticPopInFlight) {
    return;
  }

  // Real user back navigation (browser back, mobile back gesture): dismiss ONLY topmost modal
  if (modalStack.length > 0) {
    const topEntry = modalStack.pop();
    if (topEntry) {
      topEntry.historyConsumed = true;
      if (topEntry.onHistoryConsumed) {
        topEntry.onHistoryConsumed();
      }
      if (topEntry.onClose) {
        topEntry.onClose();
      }
    }
    syncStackEmptyCleanup();
  }
}

function handleGlobalKeydown(e) {
  if (e.key === 'Escape' && modalStack.length > 0) {
    const topEntry = modalStack[modalStack.length - 1];
    if (topEntry && topEntry.getCloseOnEscape() !== false) {
      e.preventDefault();
      e.stopPropagation();
      topEntry.requestClose();
    }
  }
}

export function useBackNavigation({
  isOpen,
  onClose,
  closeOnEscape = true,
  preventScroll = true,
  id = 'modal',
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const closeOnEscapeRef = useRef(closeOnEscape);
  closeOnEscapeRef.current = closeOnEscape;

  const instanceIdRef = useRef(`${id}_${Math.random().toString(36).slice(2, 9)}`);
  const isHistoryPushedRef = useRef(false);
  const [stackDepth, setStackDepth] = useState(0);

  const requestClose = useCallback(() => {
    removeModalEntry(instanceIdRef.current, isHistoryPushedRef);
    if (onCloseRef.current) {
      onCloseRef.current();
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (isOpen) {
      const instanceId = instanceIdRef.current;

      if (modalStack.length === 0) {
        prevBodyOverflow = document.body.style.overflow;
        setupGlobalListeners();
      }
      if (preventScroll) {
        document.body.style.overflow = 'hidden';
      }

      // Push history state so hardware back button closes this modal instead of leaving
      const stateObj = {
        ...(window.history.state || {}),
        _dentzyModal: instanceId,
      };
      window.history.pushState(stateObj, '');
      isHistoryPushedRef.current = true;

      const stackEntry = {
        id: instanceId,
        onClose: () => {
          if (onCloseRef.current) onCloseRef.current();
        },
        onHistoryConsumed: () => {
          isHistoryPushedRef.current = false;
        },
        requestClose,
        getCloseOnEscape: () => closeOnEscapeRef.current,
        historyConsumed: false,
      };

      modalStack.push(stackEntry);
      setStackDepth(modalStack.length - 1);

      return () => {
        removeModalEntry(instanceId, isHistoryPushedRef);
      };
    }
  }, [isOpen, preventScroll, requestClose]);

  return { requestClose, stackDepth };
}

export default useBackNavigation;
