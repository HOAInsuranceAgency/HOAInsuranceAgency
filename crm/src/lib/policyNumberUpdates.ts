import { useEffect } from 'react';

// A revision signal only. Never put an account, number or financial record in storage.
// Each tab must fetch through its own active role. Only opt in to local signals when the saving tab needs a fresh read.
const key = 'crm-linked-number-changed';

export function notifyPolicyNumberChange() {
  // Storage events reach other tabs only. The local signal also works without storage.
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(key));
  try {
    localStorage.setItem(key, crypto.randomUUID());
    localStorage.removeItem(key);
  } catch { /* Blocking local storage must not turn a committed save into a failure. */ }
}

export function usePolicyNumberRefresh(refresh: () => Promise<void>, { includeCurrentTab = false } = {}) {
  useEffect(() => {
    let pending = false;
    const resume = () => {
      if (!pending || document.visibilityState === 'hidden') return;
      pending = false;
      void refresh();
    };
    const request = () => {
      pending = true;
      resume();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === key && event.newValue) request();
    };
    if (includeCurrentTab) window.addEventListener(key, request);
    window.addEventListener('storage', changed);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      if (includeCurrentTab) window.removeEventListener(key, request);
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [refresh, includeCurrentTab]);
}
