import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { notifyPolicyNumberChange, usePolicyNumberRefresh } from './policyNumberUpdates';

it('coalesces number changes while away and refreshes once on return without sharing policy data',()=>{
  const refresh=vi.fn().mockResolvedValue(undefined);
  const {unmount}=renderHook(()=>usePolicyNumberRefresh(refresh));
  const storage=vi.spyOn(Storage.prototype,'setItem');
  const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');
  try {
    notifyPolicyNumberChange();
    const [key,newValue]=storage.mock.calls[0];
    expect(newValue).toMatch(/^[a-f0-9-]{36}$/i);
    expect(localStorage.getItem(key)).toBeNull();
    const send=()=>window.dispatchEvent(new StorageEvent('storage',{key,newValue}));
    send(); send();
    expect(refresh).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(refresh).toHaveBeenCalledTimes(1);
    send();
    expect(refresh).toHaveBeenCalledTimes(2);
    unmount();
    send();
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally { visibility.mockRestore(); storage.mockRestore(); }
});
