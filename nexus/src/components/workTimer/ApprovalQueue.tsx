'use client';

import { useState } from 'react';

import { decideEdit } from '@/app/actions/workHours';
import { Button, Input } from '@/components/ui';
import type { EditRequest } from '@/lib/workTimer/types';

import { EntrySummary } from './EntrySummary';
import type { Act } from './useAct';

function Request({ request, isOwn, busy, act }: { request: EditRequest; isOwn: boolean; busy: boolean; act: Act }) {
  const [note, setNote] = useState('');
  return (
    <li className="space-y-3">
      <p className="break-words text-sm text-foreground">
        <span className="font-medium">{request.person}</span> {request.before ? 'asks for a change' : 'asks to add time'}: {request.reason}
      </p>
      <div className="flex flex-wrap gap-2">
        {request.before && <EntrySummary title="Before" entry={request.before} />}
        <EntrySummary title={request.before ? 'After' : 'New entry'} entry={request.after} />
      </div>
      {isOwn ? (
        <p className="text-sm text-foreground-muted">This is your own request. Another admin has to decide it.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Input className="min-w-48 flex-1" aria-label={`Note to ${request.person}`} placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button disabled={busy} onClick={() => void act(() => decideEdit(request.id, true, note))}>
            Approve
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void act(() => decideEdit(request.id, false, note))}>
            Reject
          </Button>
        </div>
      )}
    </li>
  );
}

export function ApprovalQueue({ requests, adminId, busy, act }: { requests: EditRequest[]; adminId: string; busy: boolean; act: Act }) {
  if (requests.length === 0) return null;
  return (
    <section className="space-y-4 rounded-lg border border-border bg-surface px-6 py-5 shadow-sm">
      <h2 className="text-lg font-semibold text-foreground">Requests to approve ({requests.length})</h2>
      <ul className="space-y-6">
        {requests.map((r) => (
          <Request key={r.id} request={r} isOwn={r.user_id === adminId} busy={busy} act={act} />
        ))}
      </ul>
    </section>
  );
}
