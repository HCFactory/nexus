'use server';

import { requireCurrentUserAccessContext, requirePermission } from '@/lib/auth/currentUserAccess';
import { resolveUserAccess } from '@/lib/auth/permissions';
import { createServiceClient } from '@/lib/supabase/server';
import { callWorkFunction, type WorkResult } from '@/lib/workTimer/database';
import { readEntry, readEntryHistory, readOwnRequests, readPendingRequests } from '@/lib/workTimer/entries';
import type { EditDecided, EditRequest, EditRequested, EntryChange, HoursReport, ProposedEdit, WorkEntry } from '@/lib/workTimer/types';
import type { User } from '@/types/database';

const requireAdmin = () => requirePermission((access) => access.isAdmin, 'Only admins can do this');

/** Dates are Hawaii days (YYYY-MM-DD). A null person means everyone, for admins only (the database checks). */
export async function getHours(userId: string | null, from: string, to: string): Promise<WorkResult<HoursReport>> {
  const ctx = await requireCurrentUserAccessContext();
  return callWorkFunction('work_hours_report', { p_actor: ctx.user.id, p_user_id: userId, p_from: from, p_to: to });
}

/** People in the admin's organization who track time. */
export async function listTrackers(): Promise<{ id: string; name: string }[]> {
  const { orgId } = await requireAdmin();
  const { data, error } = await createServiceClient()
    .from('users')
    .select('id, display_name, role, permissions')
    .eq('organization_id', orgId)
    .order('display_name');
  if (error) throw new Error(`Could not read people: ${error.message}`);
  return (data as Pick<User, 'id' | 'display_name' | 'role' | 'permissions'>[])
    .filter((u) => resolveUserAccess(u).canTrackTime)
    .map((u) => ({ id: u.id, name: u.display_name }));
}

/** Your own entry, or one in your organization for admins. */
export async function getEntry(entryId: string): Promise<WorkEntry> {
  const ctx = await requireCurrentUserAccessContext();
  const entry = await readEntry(createServiceClient(), entryId);
  const allowed = entry && (entry.user_id === ctx.user.id || (ctx.access.isAdmin && entry.organization_id === ctx.user.organization_id));
  if (!allowed) throw new Error('Entry not found');
  return entry;
}

export async function getEntryHistory(entryId: string): Promise<EntryChange[]> {
  const { orgId } = await requireAdmin();
  return readEntryHistory(createServiceClient(), entryId, orgId);
}

export async function listPendingRequests(): Promise<EditRequest[]> {
  const { orgId } = await requireAdmin();
  return readPendingRequests(createServiceClient(), orgId);
}

export async function listMyRequests(): Promise<EditRequest[]> {
  const ctx = await requireCurrentUserAccessContext();
  return readOwnRequests(createServiceClient(), ctx.user.id);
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
