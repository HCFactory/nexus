import { guardPage } from '@/lib/auth/pageGuard';

export default async function Layout({ children }: { children: React.ReactNode }) {
  await guardPage('/hours');
  return children;
}
