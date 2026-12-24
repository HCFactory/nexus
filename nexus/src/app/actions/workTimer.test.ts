// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase, type FakeSupabase } from '@/test/fakeSupabase';

const mocks = vi.hoisted(() => ({ db: null as unknown as FakeSupabase, signedIn: null as string | null, headers: new Headers() }));

vi.mock('next/headers', () => ({ headers: async () => mocks.headers }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.signedIn ? { id: mocks.signedIn } : null } }) },
    from: mocks.db.client.from,
  }),
  createServiceClient: () => mocks.db.client,
}));

import { decideEdit, editEntryAsAdmin, getHours, requestEdit } from './workHours';
import { createProject, listMyProjects } from './workProjects';
import { addTimerTask, answerIdleTime, startTimer, stopTimer, switchTimer } from './workTimer';
import { getIdleLimit, saveIdleLimit } from './workTimerSettings';

const person = (id: string, role: string, tracksTime: boolean, organization_id = 'org-1') => ({
  id, role, organization_id, permissions: { functionalRoles: { tracksTime }, overrides: {} },
});
const IDLE_ANSWER = { kind: 'change_idle', block_id: 'b1', decision: 'keep' } as const;

beforeEach(() => {
  mocks.db = fakeSupabase({
    users: [
      person('tracker', 'user', true), person('plain', 'user', false), person('admin', 'admin', false),
      person('elsewhere', 'user', true, 'org-2'),
    ],
    work_projects: [
      { id: 'p1', owner_user_id: 'tracker', organization_id: 'org-1', name: 'Labels' },
      { id: 'p2', owner_user_id: 'elsewhere', organization_id: 'org-2', name: 'Theirs' },
    ],
    work_timer_settings: [],
  });
  mocks.signedIn = 'tracker';
  mocks.headers = new Headers({ 'sec-ch-ua': '"Google Chrome";v="159"', 'sec-ch-ua-mobile': '?0' });
});

describe('the timer', () => {
  it('starts for the signed-in person', async () => {
    mocks.db.onRpc = () => ({ data: { contact_token: 't' } });
    expect(await startTimer('p1')).toEqual({ ok: true, data: { contact_token: 't' } });
    expect(mocks.db.rpcCalls).toEqual([['work_timer_start', { p_actor: 'tracker', p_project_id: 'p1' }]]);
  });

  it('refuses to start without the switch, even for an admin', async () => {
    for (const id of ['plain', 'admin']) {
      mocks.signedIn = id;
      await expect(startTimer(null)).rejects.toThrow('not turned on');
    }
    expect(mocks.db.rpcCalls).toEqual([]);
  });

  it('refuses to start on a phone, but lets it stop', async () => {
    mocks.headers = new Headers({ 'sec-ch-ua': '"Google Chrome";v="159"', 'sec-ch-ua-mobile': '?1' });
    expect(await startTimer(null)).toMatchObject({ ok: false });
    expect(mocks.db.rpcCalls).toEqual([]);
    expect(await stopTimer('Done')).toMatchObject({ ok: true });
  });

  it('passes on what the database refuses, and throws on anything else', async () => {
    mocks.db.onRpc = () => ({ error: { message: 'Describe the task', code: 'P0001' } });
    expect(await stopTimer('')).toEqual({ ok: false, error: 'Describe the task' });
    mocks.db.onRpc = () => ({ error: { message: 'connection lost', code: '08006' } });
    await expect(stopTimer('Done')).rejects.toThrow('connection lost');
  });
});

describe('signed out', () => {
  it('every action refuses', async () => {
    mocks.signedIn = null;
    const calls = [
      () => startTimer(null), () => switchTimer(null, 'x'), () => stopTimer('x'), () => addTimerTask('s', 'x'), () => answerIdleTime('b', 'discard', ''),
      () => getHours(null, '2026-03-01', '2026-03-31'), () => requestEdit('e', 1, IDLE_ANSWER, 'x'), () => decideEdit('r', true, ''),
      () => editEntryAsAdmin('tracker', 'e', 1, IDLE_ANSWER, 'x'), () => listMyProjects(), () => createProject('tracker', 'x'), () => getIdleLimit(), () => saveIdleLimit(5),
    ];
    for (const call of calls) await expect(call()).rejects.toThrow('Not authenticated');
    expect(mocks.db.rpcCalls).toEqual([]);
  });
});

describe('hours', () => {
  it('only admins decide requests and edit other people', async () => {
    await expect(decideEdit('r1', true, '')).rejects.toThrow('Only admins');
    await expect(editEntryAsAdmin('elsewhere', 'e1', 1, IDLE_ANSWER, 'x')).rejects.toThrow('Only admins');
    mocks.signedIn = 'admin';
    await decideEdit('r1', false, 'No');
    await editEntryAsAdmin('tracker', 'e1', 2, IDLE_ANSWER, 'Meeting');
    expect(mocks.db.rpcCalls).toEqual([
      ['work_edit_decide', { p_actor: 'admin', p_request_id: 'r1', p_approve: false, p_note: 'No' }],
      ['work_entry_admin_edit', { p_actor: 'admin', p_user_id: 'tracker', p_entry_id: 'e1', p_base_version: 2, p_proposed: IDLE_ANSWER, p_reason: 'Meeting' }],
    ]);
  });
});

describe('projects', () => {
  it('lists only your own', async () => {
    expect((await listMyProjects()).map((p) => p.id)).toEqual(['p1']);
  });

  it('with tracking off, lists them only while something is unfinished', async () => {
    mocks.signedIn = 'plain';
    mocks.db.onRpc = () => ({ data: { tracks_time: false, unfinished: true } });
    expect(await listMyProjects()).toEqual([]);
    mocks.db.onRpc = () => ({ data: { tracks_time: false, unfinished: false } });
    await expect(listMyProjects()).rejects.toThrow('not turned on');
  });

  it('you create your own; an admin creates one for someone who tracks time', async () => {
    expect(await createProject('tracker', '  Boxes ')).toMatchObject({ ok: true, data: { name: 'Boxes', owner_user_id: 'tracker', created_by: 'tracker', organization_id: 'org-1' } });
    await expect(createProject('elsewhere', 'Boxes')).rejects.toThrow('your own projects');
    mocks.signedIn = 'admin';
    expect(await createProject('tracker', 'Bags')).toMatchObject({ ok: true, data: { owner_user_id: 'tracker', created_by: 'admin' } });
    for (const id of ['elsewhere', 'plain', 'admin']) expect(await createProject(id, 'Bags')).toMatchObject({ ok: false });
  });

  it('refuses blank, long and duplicate names', async () => {
    expect(await createProject('tracker', ' ')).toEqual({ ok: false, error: 'Give the project a name' });
    expect(await createProject('tracker', 'x'.repeat(201))).toMatchObject({ ok: false });
    mocks.db.failOn = (table, op) => (table === 'work_projects' && op === 'insert' ? { message: 'duplicate key', code: '23505' } : null);
    expect(await createProject('tracker', 'Labels')).toEqual({ ok: false, error: 'There is already a project with this name' });
  });
});

describe('idle limit', () => {
  it('only admins can read or change it', async () => {
    await expect(getIdleLimit()).rejects.toThrow('Only admins');
    await expect(saveIdleLimit(5)).rejects.toThrow('Only admins');
    mocks.signedIn = 'admin';
    expect(await getIdleLimit()).toBe(10);
    expect(await saveIdleLimit(5)).toEqual({ ok: true, data: 5 });
    expect(await getIdleLimit()).toBe(5);
    expect(mocks.db.tables.work_timer_settings).toMatchObject([{ organization_id: 'org-1', updated_by: 'admin' }]);
  });

  it('takes whole minutes from 1 to 60', async () => {
    mocks.signedIn = 'admin';
    for (const minutes of [0, 61, 2.5, NaN]) expect(await saveIdleLimit(minutes)).toMatchObject({ ok: false });
    expect(mocks.db.writes).toEqual([]);
  });
});
