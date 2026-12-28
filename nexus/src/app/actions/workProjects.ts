'use server';

import { requireCurrentUserAccessContext, requireOrganizationContext } from '@/lib/auth/currentUserAccess';
import { resolveUserAccess } from '@/lib/auth/permissions';
import { createServiceClient } from '@/lib/supabase/server';
import { readTimerState, type WorkResult } from '@/lib/workTimer/database';
import type { User, WorkProject } from '@/types/database';

const MAX_NAME = 200;

/** Your own projects, in every organization: a running timer can only use those of the one it started in. */
export async function listMyProjects(): Promise<WorkProject[]> {
  const ctx = await requireCurrentUserAccessContext();
  if (!ctx.access.canTrackTime && !(await readTimerState(ctx))) throw new Error('Time tracking is not turned on for you');
  const { data, error } = await createServiceClient()
    .from('work_projects')
    .select('*')
    .eq('owner_user_id', ctx.user.id)
    .order('name');
  if (error) throw new Error(`Could not read projects: ${error.message}`);
  return data as WorkProject[];
}

/** One person's projects in the admin's organization. */
export async function listProjectsFor(ownerId: string): Promise<WorkProject[]> {
  const ctx = await requireOrganizationContext();
  if (!ctx.access.isAdmin) throw new Error('Only admins can see other people\'s projects');
  const { data, error } = await createServiceClient()
    .from('work_projects')
    .select('*')
    .eq('owner_user_id', ownerId)
    .eq('organization_id', ctx.orgId)
    .order('name');
  if (error) throw new Error(`Could not read projects: ${error.message}`);
  return data as WorkProject[];
}

/** For yourself if you track time; admins can also create one for anyone who does in their organization. */
export async function createProject(ownerId: string, name: string): Promise<WorkResult<WorkProject>> {
  const ctx = await requireOrganizationContext();
  if (!ctx.access.isAdmin && ownerId !== ctx.user.id) throw new Error('You can only create your own projects');

  const db = createServiceClient();
  const { data: owner, error: ownerError } = await db
    .from('users')
    .select('role, permissions')
    .eq('id', ownerId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle();
  if (ownerError) throw new Error(`Could not read the project's owner: ${ownerError.message}`);
  if (!owner || !resolveUserAccess(owner as Pick<User, 'role' | 'permissions'>).canTrackTime) {
    return { ok: false, error: 'Time tracking is not turned on for this person' };
  }

  const cleaned = name.trim();
  if (!cleaned) return { ok: false, error: 'Give the project a name' };
  if (cleaned.length > MAX_NAME) return { ok: false, error: `Project names can be up to ${MAX_NAME} characters` };
  const { data, error } = await db
    .from('work_projects')
    .insert({ organization_id: ctx.orgId, owner_user_id: ownerId, name: cleaned, created_by: ctx.user.id })
    .select('*')
    .single();
  if (error?.code === '23505') return { ok: false, error: 'There is already a project with this name' };
  if (error) throw new Error(`Could not create the project: ${error.message}`);
  return { ok: true, data: data as WorkProject };
}
