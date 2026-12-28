'use client';

import { useEffect, useState } from 'react';

import { createProject, listProjectsFor } from '@/app/actions/workProjects';
import { getIdleLimit, saveIdleLimit } from '@/app/actions/workTimerSettings';
import { Button, Input, Label } from '@/components/ui';
import type { WorkProject } from '@/types/database';

import { useAct } from './useAct';

function IdleLimit() {
  const [minutes, setMinutes] = useState('');
  const [saved, setSaved] = useState('');
  const { act, busy, error, setError } = useAct(() => undefined);

  useEffect(() => {
    getIdleLimit().then(
      (limit) => {
        setMinutes(String(limit));
        setSaved(String(limit));
      },
      () => setError('Could not load the idle limit. Reload the page.'),
    );
  }, [setError]);

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => saveIdleLimit(Number(minutes)), (limit) => setSaved(String(limit)));
      }}
    >
      <Label htmlFor="idle-limit">Idle limit (minutes)</Label>
      <div className="flex gap-2">
        <Input id="idle-limit" type="number" min={1} max={60} step={1} required className="w-24" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy || !minutes || minutes === saved}>
          Save
        </Button>
      </div>
      <p className="text-xs text-foreground-muted">A timer pauses after this long without mouse or keyboard use. Applies to timers started from now on.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  );
}

function PersonProjects({ people }: { people: { id: string; name: string }[] }) {
  const [chosen, setChosen] = useState('');
  const owner = chosen || people[0]?.id;
  const [projects, setProjects] = useState<WorkProject[]>([]);
  const [name, setName] = useState('');
  const [revision, setRevision] = useState(0);
  const { act, busy, error, setError } = useAct(() => setRevision((r) => r + 1));

  useEffect(() => {
    let live = true;
    if (!owner) return;
    listProjectsFor(owner).then((found) => live && setProjects(found), () => live && setError('Could not load the projects. Reload the page.'));
    return () => {
      live = false;
    };
  }, [owner, revision, setError]);

  if (!owner) return <p className="text-sm text-foreground-muted">Nobody tracks time yet. Turn on &quot;Tracks time&quot; for a person in Admin.</p>;
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void act(() => createProject(owner, name), () => setName(''));
      }}
    >
      <Label htmlFor="project-owner">Projects for</Label>
      <div className="flex flex-wrap gap-2">
        <select
          id="project-owner"
          value={owner}
          onChange={(e) => setChosen(e.target.value)}
          className="h-9 min-w-40 flex-1 rounded-md border border-border bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        >
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <Input aria-label="New project name" placeholder="New project name" maxLength={200} className="min-w-40 flex-1" value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="outline" disabled={busy || !name.trim()}>
          Add project
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <p className="break-words text-sm text-foreground-muted">{projects.length > 0 ? projects.map((p) => p.name).join(', ') : 'No projects yet.'}</p>
    </form>
  );
}

export function TimerSettings({ people }: { people: { id: string; name: string }[] }) {
  return (
    <section className="space-y-6 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <h2 className="text-lg font-semibold text-foreground">Projects and idle limit</h2>
      <PersonProjects people={people} />
      <IdleLimit />
    </section>
  );
}
