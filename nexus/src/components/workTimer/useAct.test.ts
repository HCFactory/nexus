import { act as render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useAct } from './useAct';

describe('useAct', () => {
  it('a saved action still counts as saved when the refresh after it fails', async () => {
    const { result } = renderHook(() => useAct(async () => { throw new Error('offline'); }));
    let saved: boolean | undefined;
    await render(async () => { saved = await result.current.act(async () => ({ ok: true, data: 1 })); });
    expect(saved).toBe(true);
    expect(result.current.error).toMatch(/^Saved/);
  });

  it('a refused or failed action is not saved, and does not refresh', async () => {
    const after = vi.fn();
    const { result } = renderHook(() => useAct(after));
    const saved: boolean[] = [];
    await render(async () => { saved.push(await result.current.act(async () => ({ ok: false, error: 'Describe the task' }))); });
    expect(result.current.error).toBe('Describe the task');
    await render(async () => { saved.push(await result.current.act(async () => { throw new Error('offline'); })); });
    expect(saved).toEqual([false, false]);
    expect(after).not.toHaveBeenCalled();
  });
});
