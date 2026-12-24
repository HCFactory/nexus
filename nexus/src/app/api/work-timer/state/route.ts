import { NextResponse } from 'next/server';

import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';
import { readTimerState } from '@/lib/workTimer/database';

export const dynamic = 'force-dynamic';

export async function GET() {
  const ctx = await getCurrentUserAccessContext();
  if (!ctx) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  const state = await readTimerState(ctx);
  if (!state) return NextResponse.json({ error: 'Time tracking is not turned on for you' }, { status: 403 });
  return NextResponse.json(state, { headers: { 'Cache-Control': 'no-store' } });
}
