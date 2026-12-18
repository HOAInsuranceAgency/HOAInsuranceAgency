import { useEffect } from 'react';

// A revision signal only. Never put an account, number or financial record in storage.
// Each tab must fetch through its own active role. The saving tab updates in place.
const key = 'crm-linked-number-changed';

export function notifyPolicyNumberChange() {
  try {
    localStorage.setItem(key, crypto.randomUUID());
    localStorage.removeItem(key);
  } catch { /* Blocking local storage must not turn a committed save into a failure. */ }
}

export function usePolicyNumberRefresh(refresh: () => Promise<void>) {
  useEffect(() => {
    let pending = false;
    const resume = () => {
      if (!pending || document.visibilityState === 'hidden') return;
      pending = false;
      void refresh();
    };
    const changed = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      pending = true;
      resume();
    };
    window.addEventListener('storage', changed);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('storage', changed);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [refresh]);
}
