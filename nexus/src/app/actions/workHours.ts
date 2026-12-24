'use server';

import { requireCurrentUserAccessContext, requirePermission } from '@/lib/auth/currentUserAccess';
import { callWorkFunction, type WorkResult } from '@/lib/workTimer/database';
import type { EditDecided, EditRequested, HoursReport, ProposedEdit, WorkEntry } from '@/lib/workTimer/types';

const requireAdmin = () => requirePermission((access) => access.isAdmin, 'Only admins can do this');

/** Dates are Hawaii days (YYYY-MM-DD). A null person means everyone, for admins only (the database checks). */
export async function getHours(userId: string | null, from: string, to: string): Promise<WorkResult<HoursReport>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_hours_report', { p_actor: ctx.user.id, p_user_id: userId, p_from: from, p_to: to });
}

/** Ask an admin to change your own finished entry, or to add one (entry and version null). */
export async function requestEdit(
  entryId: string | null,
  baseVersion: number | null,
  proposed: ProposedEdit,
  reason: string,
): Promise<WorkResult<EditRequested>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_edit_request', {
    p_actor: ctx.user.id,
    p_entry_id: entryId,
    p_base_version: baseVersion,
    p_proposed: proposed,
    p_reason: reason,
  });
}

export async function decideEdit(requestId: string, approve: boolean, note: string): Promise<WorkResult<EditDecided>> {
  const ctx = await requireAdmin();
  return callWorkFunction('work_edit_decide', {
    p_actor: ctx.user.id,
    p_request_id: requestId,
    p_approve: approve,
    p_note: note,
  });
}

export async function editEntryAsAdmin(
  userId: string,
  entryId: string | null,
  baseVersion: number | null,
  proposed: ProposedEdit,
  reason: string,
): Promise<WorkResult<WorkEntry>> {
  const ctx = await requireAdmin();
  return callWorkFunction('work_entry_admin_edit', {
    p_actor: ctx.user.id,
    p_user_id: userId,
    p_entry_id: entryId,
    p_base_version: baseVersion,
    p_proposed: proposed,
    p_reason: reason,
  });
}
