'use client';

import { useId, useState } from 'react';

import { createProject } from '@/app/actions/workProjects';
import { Button, Input, Label } from '@/components/ui';
import type { WorkProject } from '@/types/database';

import type { Act } from './TimerPage';

export interface ProjectProps {
  projects: WorkProject[];
  userId: string;
  onProjectCreated: (project: WorkProject) => void;
}

/** Choose one of your projects, internal work (null), or create a project. */
export function ProjectPicker({
  label,
  value,
  onChange,
  busy,
  act,
  projects,
  userId,
  onProjectCreated,
}: ProjectProps & { label: string; value: string | null; onChange: (projectId: string | null) => void; busy: boolean; act: Act }) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');

  const create = () =>
    act(
      () => createProject(userId, name),
      (project) => {
        onProjectCreated(project);
        onChange(project.id);
        setName('');
        setAdding(false);
      },
    );

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <select
          id={id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || null)}
          className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="">Internal work (no project)</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {!adding && (
          <Button type="button" variant="outline" onClick={() => setAdding(true)}>
            New project
          </Button>
        )}
      </div>
      {adding && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <Input autoFocus aria-label="New project name" placeholder="Project name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy || !name.trim()}>
            Create
          </Button>
          <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
            Cancel
          </Button>
        </form>
      )}
    </div>
  );
}
