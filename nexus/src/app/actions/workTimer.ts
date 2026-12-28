'use server';

import { headers } from 'next/headers';

import { requireCurrentUserAccessContext, requirePermission } from '@/lib/auth/currentUserAccess';
import { callWorkFunction, type WorkResult } from '@/lib/workTimer/database';
import { startRefusal } from '@/lib/workTimer/device';
import type { IdleDecision, StartedTimer, WorkEntry } from '@/lib/workTimer/types';

// Only starting needs "Tracks time": someone whose tracking was turned off must
// still be able to finish. The database checks that the time is theirs.

export async function startTimer(projectId: string | null): Promise<WorkResult<StartedTimer>> {
  const ctx = await requirePermission((access) => access.canTrackTime, 'Time tracking is not turned on for you');
  const refusal = startRefusal(await headers());
  if (refusal) {
    console.warn(`Work timer start refused: ${refusal}`);
    return { ok: false, error: refusal };
  }
  return callWorkFunction('work_timer_start', { p_actor: ctx.user.id, p_project_id: projectId });
}

export async function switchTimer(projectId: string | null, task: string): Promise<WorkResult<WorkEntry>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_timer_switch', { p_actor: ctx.user.id, p_project_id: projectId, p_task: task });
}

export async function stopTimer(task: string): Promise<WorkResult<WorkEntry>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_timer_stop', { p_actor: ctx.user.id, p_task: task });
}

export async function addTimerTask(segmentId: string, description: string): Promise<WorkResult<WorkEntry>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_timer_add_task', { p_actor: ctx.user.id, p_segment_id: segmentId, p_description: description });
}

export async function answerIdleTime(blockId: string, decision: IdleDecision, reason: string): Promise<WorkResult<WorkEntry>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_timer_resolve_idle', {
    p_actor: ctx.user.id,
    p_block_id: blockId,
    p_decision: decision,
    p_reason: reason,
  });
}
