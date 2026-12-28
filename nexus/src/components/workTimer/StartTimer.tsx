'use client';

import { Play } from 'lucide-react';
import { useEffect, useState } from 'react';

import { startTimer } from '@/app/actions/workTimer';
import { Button } from '@/components/ui';
import { saveContact } from '@/lib/workTimer/contact';

import { ProjectPicker, type ProjectProps } from './ProjectPicker';
import type { Act } from './useAct';

const BLOCKED = 'Chrome is blocking this. Click the icon left of the web address, allow "Your device use", then press Start again.';

export function StartTimer({ busy, act, onError, ...projectProps }: ProjectProps & { busy: boolean; act: Act; onError: (message: string) => void }) {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const supported = Boolean(window.IdleDetector);

  useEffect(() => {
    if (!supported) return;
    navigator.permissions.query({ name: 'idle-detection' as PermissionName }).then((p) => setPermission(p.state), () => undefined);
  }, [supported]);

  if (!supported) {
    return (
      <section className="rounded-lg border border-border bg-surface px-6 py-5 text-sm text-foreground-muted">
        No timer is running. Start one in Chrome or Edge on a computer; you can view and stop it here.
      </section>
    );
  }

  const start = async () => {
    // First, because Chrome only asks while it is still handling the click.
    const answer = await window.IdleDetector!.requestPermission();
    setPermission(answer);
    if (answer !== 'granted') {
      onError(BLOCKED);
      return;
    }
    await act(
      () => startTimer(projectId),
      ({ entry, contact_token }) =>
        saveContact({ token: contact_token, userId: entry.user_id, entryId: entry.id, idleLimitMinutes: entry.idle_limit_minutes! }),
    );
  };

  return (
    <section aria-label="Start a timer" className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <ProjectPicker label="Project" value={projectId} onChange={setProjectId} busy={busy} act={act} {...projectProps} />
      {permission === 'prompt' && (
        <p className="text-sm text-foreground-muted">
          The first time, Chrome asks to know when you are using this device. Choose Allow. Nexus only learns whether you are active or away, never what you do.
        </p>
      )}
      {permission === 'denied' && <p className="text-sm text-destructive">{BLOCKED}</p>}
      <Button size="lg" disabled={busy} onClick={() => void start()}>
        <Play /> Start
      </Button>
      <p className="text-xs text-foreground-muted">Keep a Nexus tab open while you work. Any Nexus page keeps the timer running.</p>
      <details className="text-xs text-foreground-muted">
        <summary className="cursor-pointer">Set up this computer so the timer does not stop by itself</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Pin the Nexus tab: right-click the tab and choose Pin.</li>
          <li>In Chrome, open Settings, then Performance. Under &quot;Always keep these sites active&quot;, add {window.location.host}.</li>
        </ol>
        <p className="mt-2">If the computer sleeps for 10 minutes or more, the timer stops at the last moment it was awake.</p>
      </details>
    </section>
  );
}
