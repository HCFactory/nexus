import { HoursPage } from '@/components/workTimer/HoursPage';
import { getCurrentUserAccessContext } from '@/lib/auth/currentUserAccess';

export default async function Page() {
  const ctx = await getCurrentUserAccessContext();
  return ctx && <HoursPage adminId={ctx.user.id} />;
}
