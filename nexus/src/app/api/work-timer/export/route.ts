import { NextResponse } from 'next/server';

import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';
import { hoursCsv } from '@/lib/workTimer/csv';
import { callWorkFunction } from '@/lib/workTimer/database';
import type { HoursReport } from '@/lib/workTimer/types';

export const dynamic = 'force-dynamic';

const DAY = /^\d{4}-\d\d-\d\d$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Hours as CSV, for admins. No `user` means everyone. */
export async function GET(request: Request) {
  const ctx = await getCurrentUserAccessContext();
  if (!ctx) return NextResponse.json({ error: 'Not signed in' }, { status: 401 });
  if (!ctx.access.isAdmin) return NextResponse.json({ error: 'Only admins can export hours' }, { status: 403 });

  const query = new URL(request.url).searchParams;
  const [from, to, user] = [query.get('from') ?? '', query.get('to') ?? '', query.get('user')];
  if (!DAY.test(from) || !DAY.test(to) || (user && !UUID.test(user))) {
    return NextResponse.json({ error: 'Choose a person and dates' }, { status: 400 });
  }

  const result = await callWorkFunction<HoursReport>('work_hours_report', { p_actor: ctx.user.id, p_user_id: user || null, p_from: from, p_to: to });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return new NextResponse(hoursCsv(result.data), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="hours-${from}-to-${to}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
