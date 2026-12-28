import { redirect } from 'next/navigation';

import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';
import { canOpenPath, landingPath } from '@/lib/auth/pageAccess';
import { readTimerState } from '@/lib/workTimer/database';

// Also open to someone whose tracking was turned off, until nothing of theirs is unfinished.
export default async function Layout({ children }: { children: React.ReactNode }) {
  const ctx = await getCurrentUserAccessContext();
  if (ctx && !canOpenPath(ctx.access, '/timer') && !(await readTimerState(ctx))) redirect(landingPath(ctx.access));
  return children;
}
