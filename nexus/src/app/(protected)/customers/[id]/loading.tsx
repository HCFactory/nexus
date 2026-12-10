import { PageLoader } from '@/components/ui/Loader';

// Shown right away when a row in the list is opened, while this page's data loads.
// (The app-wide loading screen only appears when switching sections.)
export default function Loading() {
  return <PageLoader />;
}
