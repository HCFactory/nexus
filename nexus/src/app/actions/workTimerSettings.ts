'use server';

import { requirePermission } from '@/lib/auth/currentUserAccess';
import { createServiceClient } from '@/lib/supabase/server';
import type { WorkResult } from '@/lib/workTimer/database';

/** Same as the column default in migration 079. */
const DEFAULT_IDLE_LIMIT = 10;

const requireAdmin = () => requirePermission((access) => access.isAdmin, 'Only admins can change the idle limit');

export async function getIdleLimit(): Promise<number> {
  const { orgId } = await requireAdmin();
  const { data, error } = await createServiceClient()
    .from('work_timer_settings')
    .select('idle_limit_minutes')
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the idle limit: ${error.message}`);
  return data?.idle_limit_minutes ?? DEFAULT_IDLE_LIMIT;
}

/** Applies to timers started from now on; a running one keeps its limit. */
export async function saveIdleLimit(minutes: number): Promise<WorkResult<number>> {
  const { orgId, user } = await requireAdmin();
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) {
    return { ok: false, error: 'The idle limit is a whole number of minutes from 1 to 60' };
  }
  const { error } = await createServiceClient()
    .from('work_timer_settings')
    .upsert(
      { organization_id: orgId, idle_limit_minutes: minutes, updated_at: new Date().toISOString(), updated_by: user.id },
      { onConflict: 'organization_id' },
    );
  if (error) throw new Error(`Could not save the idle limit: ${error.message}`);
  return { ok: true, data: minutes };
}
