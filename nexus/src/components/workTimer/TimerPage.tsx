'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { listMyProjects } from '@/app/actions/workProjects';
import { formatDuration } from '@/lib/workTimer/format';
import type { TimerState } from '@/lib/workTimer/types';
import type { WorkProject } from '@/types/database';

import { RunningTimer } from './RunningTimer';
import { StartTimer } from './StartTimer';
import { TimerHistory } from './TimerHistory';
import { UnfinishedTime } from './UnfinishedTime';
import { useAct } from './useAct';

const REFRESH_MS = 15_000;

export function TimerPage({ userId, organizationId }: { userId: string; organizationId: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<TimerState | null>(null);
  /** Server clock minus this computer's. */
  const [clockOffset, setClockOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [projects, setProjects] = useState<WorkProject[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Changes when finished time may have changed, so the history reloads. */
  const [revision, setRevision] = useState(0);

  const refresh = useCallback(async () => {
    const reply = await fetch('/api/work-timer/state', { cache: 'no-store' });
    if (reply.redirected || reply.status === 401 || reply.status === 403) {
      router.push('/');
      return;
    }
    if (!reply.ok) throw new Error(`Timer state: ${reply.status}`);
    const next = (await reply.json()) as TimerState;
    setState(next);
    setClockOffset(Date.parse(next.now) - Date.now());
  }, [router]);

  useEffect(() => {
    const load = () => {
      if (!document.hidden) refresh().then(() => setLoadError(null), () => setLoadError('Could not load the timer. Trying again.'));
    };
    load();
    listMyProjects().then(setProjects, () => setLoadError('Could not load your projects. Reload the page.'));
    const refreshing = setInterval(load, REFRESH_MS);
    const ticking = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(refreshing);
      clearInterval(ticking);
      document.removeEventListener('visibilitychange', load);
    };
  }, [refresh]);

  const { act, busy, error: actError, setError } = useAct(async () => {
    await refresh();
    setRevision((r) => r + 1);
  });
  const error = actError ?? loadError;

  const serverNow = now + clockOffset;
  const running = state?.running ?? null;
  const away = running?.idle_blocks.some((b) => !b.ended_at) ?? false;
  const sinceLoaded = state && running && !away ? Math.max(0, (serverNow - Date.parse(state.now)) / 1000) : 0;
  const usable = projects.filter((p) => p.organization_id === (running?.organization_id ?? organizationId));
  const projectProps = {
    projects: usable,
    userId,
    onProjectCreated: (p: WorkProject) => setProjects((all) => [...all, p].sort((a, b) => a.name.localeCompare(b.name))),
  };

  return (
    <main className="flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-bold text-foreground lg:text-2xl">Timer</h1>
          {state && <p className="text-sm text-foreground-muted">Today: {formatDuration(state.today_seconds + sinceLoaded)}</p>}
        </div>
        {error && (
          <p role="alert" className="rounded-md bg-destructive-subtle px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {!state ? (
          !error && <p className="text-foreground-muted">Loading...</p>
        ) : (
          <>
            {running ? (
              <RunningTimer key={running.segments.at(-1)?.id} entry={running} away={away} serverNow={serverNow} busy={busy} act={act} {...projectProps} />
            ) : (
              state.tracks_time && <StartTimer busy={busy} act={act} onError={setError} {...projectProps} />
            )}
            <UnfinishedTime state={state} busy={busy} act={act} />
            {state.tracks_time && <TimerHistory userId={userId} projects={projects} revision={`${revision}-${running?.id ?? ''}`} busy={busy} act={act} />}
          </>
        )}
      </div>
    </main>
  );
}
