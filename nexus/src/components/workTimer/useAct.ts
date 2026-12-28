'use client';

import { useState } from 'react';

import type { WorkResult } from '@/lib/workTimer/database';

/** Runs a server action, then `after`. Resolves to true if it worked. */
export type Act = <T>(action: () => Promise<WorkResult<T>>, done?: (data: T) => void) => Promise<boolean>;

export function useAct(after: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act: Act = async (action, done) => {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      done?.(result.data);
      try {
        await after();
      } catch {
        setError('Saved, but this page could not refresh. Reload it to see the change.');
      }
      return true;
    } catch {
      setError('That did not work. Reload the page and try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { act, busy, error, setError };
}
