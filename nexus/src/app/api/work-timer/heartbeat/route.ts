import { NextResponse } from 'next/server';

import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';
import { callWorkFunction } from '@/lib/workTimer/database';
import type { HeartbeatReply } from '@/lib/workTimer/types';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Contact from the computer running a timer. 409 means it no longer counts, with the reason. */
export async function POST(request: Request) {
  const ctx = await getCurrentUserAccessContext();
  if (!ctx) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { token?: unknown; state?: unknown } | null;
  const { token, state } = body ?? {};
  if (typeof token !== 'string' || !UUID.test(token) || (state !== 'active' && state !== 'idle')) {
    return NextResponse.json({ error: 'Bad heartbeat' }, { status: 400 });
  }

  const result = await callWorkFunction<HeartbeatReply>('work_timer_heartbeat', {
    p_actor: ctx.user.id,
    p_token: token,
    p_user_state: state,
  });
  if (!result.ok) throw new Error(result.error);
  if (!result.data.accepted) {
    console.warn(`Work timer heartbeat refused: ${result.data.reason}, entry ${result.data.entry_id ?? 'none'}`);
  }
  return NextResponse.json(result.data, { status: result.data.accepted ? 200 : 409 });
}
