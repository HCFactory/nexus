import { TimerPage } from '@/components/workTimer/TimerPage';
import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';

export default async function Page() {
  const ctx = await getCurrentUserAccessContext();
  return ctx && <TimerPage userId={ctx.user.id} organizationId={ctx.user.organization_id} />;
}
