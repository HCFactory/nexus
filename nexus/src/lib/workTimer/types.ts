/** What the work timer's database functions return (migration 079). Times are ISO strings. */

export type IdleDecision = 'keep' | 'discard';

export interface WorkEntry {
  id: string;
  organization_id: string;
  user_id: string;
  source: 'timer' | 'manual';
  started_at: string;
  ended_at: string | null;
  end_reason: 'stopped' | 'lost_contact' | 'manual' | null;
  idle_limit_minutes: number | null;
  version: number;
  segments: {
    id: string;
    project_id: string | null;
    project_name: string | null;
    started_at: string;
    ended_at: string | null;
    tasks: string[];
  }[];
  idle_blocks: {
    id: string;
    started_at: string;
    ended_at: string | null;
    decision: IdleDecision | null;
    reason: string | null;
  }[];
}

export interface TimerState {
  now: string;
  tracks_time: boolean;
  /** Something is running, needs a task or awaits an idle answer. */
  unfinished: boolean;
  running: (WorkEntry & { last_contact_at: string }) | null;
  needs_task: {
    segment_id: string;
    entry_id: string;
    project_id: string | null;
    project_name: string | null;
    started_at: string;
    ended_at: string;
  }[];
  idle_questions: { block_id: string; entry_id: string; started_at: string; ended_at: string }[];
  today_seconds: number;
}

export interface StartedTimer {
  entry: WorkEntry;
  contact_token: string;
}

export type HeartbeatReply =
  | { accepted: true; entry_id: string; now: string }
  | { accepted: false; reason: 'not_running' | 'tracking_off' | 'other_computer'; entry_id?: string };

export type ProposedEdit =
  | { kind: 'add_entry'; started_at: string; ended_at: string; project_id: string | null; tasks: string[] }
  | { kind: 'change_times'; started_at: string; ended_at: string }
  | { kind: 'change_project'; segment_id: string; project_id: string | null }
  | { kind: 'change_idle'; block_id: string; decision: IdleDecision };

export interface EditRequested {
  request_id: string;
  before: WorkEntry | null;
  after: WorkEntry;
}

export interface EditDecided {
  status: 'approved' | 'rejected';
  entry: WorkEntry | null;
}

export interface EditRequest {
  id: string;
  user_id: string;
  person: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'replaced';
  decision_note: string | null;
  created_at: string;
  /** Null when the request adds an entry. */
  before: WorkEntry | null;
  after: WorkEntry;
}

export interface EntryChange {
  id: string;
  action: 'task_added' | 'idle_answered' | 'edit_requested' | 'edit_approved' | 'edit_rejected' | 'admin_edited';
  actor: string;
  reason: string | null;
  created_at: string;
  before: WorkEntry | null;
  after: WorkEntry | null;
}

export type HoursFlag = 'lost_contact' | 'needs_task' | 'idle_unanswered' | 'idle_kept' | 'pending_request';

export interface HoursReport {
  rows: {
    entry_id: string;
    segment_id: string;
    user_id: string;
    person: string;
    date: string;
    project_id: string | null;
    project_name: string | null;
    started_at: string;
    ended_at: string;
    seconds: number;
    hours: number;
    kept_idle_seconds: number;
    unanswered_idle_seconds: number;
    tasks: string[];
    source: 'timer' | 'manual';
    version: number;
    flags: HoursFlag[];
  }[];
  total_seconds: number;
  running: { entry_id: string; user_id: string; person: string; started_at: string }[];
}
