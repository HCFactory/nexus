import { createServiceClient } from '@/lib/supabase/server';

import type { EditRequest, EntryChange, WorkEntry } from './types';

type Db = ReturnType<typeof createServiceClient>;
type Reply = { data: unknown; error: { message: string } | null };

async function rows<T>(what: string, query: PromiseLike<Reply>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(`Could not read ${what}: ${error.message}`);
  return data as T[];
}

async function namesById(db: Db, ids: string[]): Promise<Map<string, string>> {
  const users = await rows<{ id: string; display_name: string }>('people', db.from('users').select('id, display_name').in('id', [...new Set(ids)]));
  return new Map(users.map((u) => [u.id, u.display_name]));
}

/** One entry in the shape the database functions return, or null. */
export async function readEntry(db: Db, entryId: string): Promise<WorkEntry | null> {
  type Segment = Omit<WorkEntry['segments'][number], 'project_name' | 'tasks'>;
  const [entry] = await rows<Omit<WorkEntry, 'segments' | 'idle_blocks'>>(
    'the entry',
    db.from('work_entries').select('id, organization_id, user_id, source, started_at, ended_at, end_reason, idle_limit_minutes, version').eq('id', entryId),
  );
  if (!entry) return null;
  const [segments, idle_blocks] = await Promise.all([
    rows<Segment>('the entry', db.from('work_segments').select('id, project_id, started_at, ended_at').eq('entry_id', entryId).order('started_at')),
    rows<WorkEntry['idle_blocks'][number]>(
      'idle time',
      db.from('work_idle_blocks').select('id, started_at, ended_at, decision, reason').eq('entry_id', entryId).order('started_at'),
    ),
  ]);
  const [tasks, projects] = await Promise.all([
    rows<{ segment_id: string; description: string }>(
      'tasks',
      db.from('work_tasks').select('segment_id, description').in('segment_id', segments.map((s) => s.id)).order('created_at'),
    ),
    rows<{ id: string; name: string }>(
      'projects',
      db.from('work_projects').select('id, name').in('id', segments.flatMap((s) => s.project_id ?? [])),
    ),
  ]);
  return {
    ...entry,
    idle_blocks,
    segments: segments.map((s) => ({
      ...s,
      project_name: projects.find((p) => p.id === s.project_id)?.name ?? null,
      tasks: tasks.filter((t) => t.segment_id === s.id).map((t) => t.description),
    })),
  };
}

type RequestRow = Omit<EditRequest, 'person' | 'after'>;
const REQUEST_COLUMNS = 'id, user_id, reason, status, decision_note, created_at, before';

async function withNamesAndResult(db: Db, requests: RequestRow[]): Promise<EditRequest[]> {
  const [names, results] = await Promise.all([
    namesById(db, requests.map((r) => r.user_id)),
    rows<{ request_id: string; after: WorkEntry }>(
      'requests',
      db.from('work_audit_log').select('request_id, after').eq('action', 'edit_requested').in('request_id', requests.map((r) => r.id)),
    ),
  ]);
  const after = new Map(results.map((r) => [r.request_id, r.after]));
  return requests.map((r) => ({ ...r, person: names.get(r.user_id) ?? '', after: after.get(r.id)! }));
}

export async function readPendingRequests(db: Db, organizationId: string): Promise<EditRequest[]> {
  return withNamesAndResult(
    db,
    await rows('requests', db.from('work_edit_requests').select(REQUEST_COLUMNS).eq('organization_id', organizationId).eq('status', 'pending').order('created_at')),
  );
}

export async function readOwnRequests(db: Db, userId: string): Promise<EditRequest[]> {
  return withNamesAndResult(
    db,
    await rows('requests', db.from('work_edit_requests').select(REQUEST_COLUMNS).eq('user_id', userId).order('created_at', { ascending: false }).limit(10)),
  );
}

export async function readEntryHistory(db: Db, entryId: string, organizationId: string): Promise<EntryChange[]> {
  const changes = await rows<Omit<EntryChange, 'actor'> & { actor_id: string }>(
    'the change history',
    db
      .from('work_audit_log')
      .select('id, action, actor_id, reason, created_at, before, after')
      .eq('entry_id', entryId)
      .eq('organization_id', organizationId)
      .order('created_at', { ascending: false }),
  );
  const names = await namesById(db, changes.map((c) => c.actor_id));
  return changes.map(({ actor_id, ...change }) => ({ ...change, actor: names.get(actor_id) ?? '' }));
}
