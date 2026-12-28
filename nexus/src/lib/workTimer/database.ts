import { requireCurrentUserAccessContext, type CurrentUserAccessContext } from '@/lib/auth/currentUserAccess';
import { createServiceClient } from '@/lib/supabase/server';

import type { TimerState } from './types';

/** Refusals are returned, because production hides the message of an error thrown by a server action. */
export type WorkResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** What a plain `raise exception` in the database arrives as. */
const REFUSED = 'P0001';

export async function callWorkFunction<T>(name: string, args: Record<string, unknown>): Promise<WorkResult<T>> {
  const { data, error } = await createServiceClient().rpc(name, args);
  if (!error) return { ok: true, data: data as T };
  if (error.code === REFUSED) return { ok: false, error: error.message };
  throw new Error(`${name} failed: ${error.message}`);
}

/**
 * The timer's state, or null for someone who may not see it. With tracking
 * turned off, they keep access until nothing of theirs is unfinished.
 */
export async function readTimerState(ctx: CurrentUserAccessContext): Promise<TimerState | null> {
  const result = await callWorkFunction<TimerState>('work_timer_state', { p_actor: ctx.user.id });
  if (!result.ok) throw new Error(result.error);
  return result.data.tracks_time || result.data.unfinished ? result.data : null;
}

/** The signed-in person, if they may see their own timer data (same rule as `readTimerState`). */
export async function requireTimerAccess(): Promise<CurrentUserAccessContext> {
  const ctx = await requireCurrentUserAccessContext();
  if (!ctx.access.canTrackTime && !(await readTimerState(ctx))) throw new Error('Time tracking is not turned on for you');
  return ctx;
}
