// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeSupabase, type FakeSupabase } from '@/test/fakeSupabase';

const mocks = vi.hoisted(() => ({ db: null as unknown as FakeSupabase, signedIn: null as string | null }));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.signedIn ? { id: mocks.signedIn } : null } }) },
    from: mocks.db.client.from,
  }),
  createServiceClient: () => mocks.db.client,
}));

import { GET as EXPORT } from './export/route';
import { POST } from './heartbeat/route';
import { GET } from './state/route';

const TOKEN = '11111111-2222-4333-8444-555555555555';
const beat = (body: unknown) =>
  POST(new Request('http://localhost/api/work-timer/heartbeat', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));

beforeEach(() => {
  mocks.db = fakeSupabase({ users: [{ id: 'u1', role: 'user', organization_id: 'org-1', permissions: null }] });
  mocks.signedIn = 'u1';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('heartbeat', () => {
  it('sends the signed-in person, never one named by the browser', async () => {
    mocks.db.onRpc = () => ({ data: { accepted: true, entry_id: 'e1', now: 'n' } });
    expect((await beat({ token: TOKEN, state: 'idle', p_actor: 'someone-else' })).status).toBe(200);
    expect(mocks.db.rpcCalls).toEqual([['work_timer_heartbeat', { p_actor: 'u1', p_token: TOKEN, p_user_state: 'idle' }]]);
  });

  it('answers 409 with the reason, and logs it, when contact no longer counts', async () => {
    mocks.db.onRpc = () => ({ data: { accepted: false, reason: 'tracking_off', entry_id: 'e1' } });
    const res = await beat({ token: TOKEN, state: 'active' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ reason: 'tracking_off' });
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/tracking_off.*e1/));
  });

  it('refuses bad input and signed-out callers before the database', async () => {
    for (const body of ['not json', 'null', {}, { token: 'x', state: 'active' }, { token: TOKEN, state: 'asleep' }]) {
      expect((await beat(body)).status).toBe(400);
    }
    mocks.signedIn = null;
    expect((await beat({ token: TOKEN, state: 'active' })).status).toBe(401);
    expect(mocks.db.rpcCalls).toEqual([]);
  });
});

describe('export', () => {
  const get = (query: string) => EXPORT(new Request(`http://localhost/api/work-timer/export?${query}`));

  it('is for admins only', async () => {
    expect((await get('from=2026-03-01&to=2026-03-07')).status).toBe(403);
    mocks.signedIn = null;
    expect((await get('from=2026-03-01&to=2026-03-07')).status).toBe(401);
    expect(mocks.db.rpcCalls).toEqual([]);
  });

  it('downloads the report for the chosen person and dates', async () => {
    mocks.db.tables.users[0].role = 'admin';
    mocks.db.onRpc = () => ({ data: { rows: [], total_seconds: 0, running: [] } });
    const res = await get(`user=${TOKEN}&from=2026-03-01&to=2026-03-07`);
    expect(res.headers.get('content-disposition')).toContain('hours-2026-03-01-to-2026-03-07.csv');
    expect(await res.text()).toMatch(/^Person,Date/);
    await get('user=&from=2026-03-01&to=2026-03-07');
    expect(mocks.db.rpcCalls.map(([, args]) => (args as { p_user_id: string | null }).p_user_id)).toEqual([TOKEN, null]);
    for (const bad of ['', 'from=x&to=2026-03-07', 'user=x&from=2026-03-01&to=2026-03-07']) expect((await get(bad)).status).toBe(400);
  });
});

describe('state', () => {
  it('is refused only when tracking is off and nothing is unfinished', async () => {
    const status = async (tracks_time: boolean, unfinished: boolean) => {
      mocks.db.onRpc = () => ({ data: { tracks_time, unfinished } });
      return (await GET()).status;
    };
    expect([await status(true, false), await status(false, true), await status(false, false)]).toEqual([200, 200, 403]);
    mocks.signedIn = null;
    expect((await GET()).status).toBe(401);
  });
});
