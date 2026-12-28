-- Work timer: projects, entries, segments, tasks, idle time, edit requests and
-- an audit log. New tables only. Re-runnable.
--
-- Server only (service role). Times, approvals and audit rows change only
-- through the functions below; even the service role cannot write them
-- directly. Each function takes the signed-in user's id as p_actor and reads
-- that person's role, organization and "tracksTime" switch itself.
--
-- Every time comes from the database clock. A running entry that has not been
-- heard from for 10 minutes ends at its last contact, the next time any
-- function touches it.

begin;
-- Foreign keys briefly lock users and organizations.
set local lock_timeout = '5s';

create table if not exists public.work_timer_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  idle_limit_minutes integer not null default 10 check (idle_limit_minutes between 1 and 60),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id) on delete set null
);

create table if not exists public.work_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  owner_user_id uuid not null references public.users(id) on delete restrict,
  name text not null check (name ~ '\S' and char_length(name) <= 200),
  created_by uuid not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table if not exists public.work_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete restrict,
  source text not null check (source in ('timer', 'manual')),
  idle_limit_minutes integer,
  started_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('stopped', 'lost_contact', 'manual')),
  last_contact_at timestamptz,
  contact_token uuid,
  max_contact_gap_seconds integer not null default 0,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  check (ended_at >= started_at),
  check ((ended_at is null) = (end_reason is null)),
  check (source = 'manual' or (idle_limit_minutes is not null and last_contact_at is not null and contact_token is not null)),
  check (source = 'timer' or ended_at is not null)
);

create table if not exists public.work_segments (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.work_entries(id) on delete restrict,
  project_id uuid references public.work_projects(id) on delete restrict,
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at >= started_at)
);

create table if not exists public.work_tasks (
  id uuid primary key default gen_random_uuid(),
  segment_id uuid not null references public.work_segments(id) on delete cascade,
  description text not null check (description ~ '\S' and char_length(description) <= 500),
  created_at timestamptz not null default clock_timestamp()
);

create table if not exists public.work_idle_blocks (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.work_entries(id) on delete restrict,
  started_at timestamptz not null,
  ended_at timestamptz check (ended_at >= started_at),
  decision text check (decision in ('keep', 'discard')),
  reason text,
  decided_at timestamptz,
  check (decision is distinct from 'keep' or coalesce(reason, '') ~ '\S'),
  check ((decision is null) = (decided_at is null)),
  check (decision is null or ended_at is not null)
);

create table if not exists public.work_edit_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete restrict,
  requested_by uuid not null references public.users(id) on delete restrict,
  entry_id uuid references public.work_entries(id) on delete restrict,
  reason text not null check (reason ~ '\S'),
  before jsonb,
  proposed jsonb not null,
  base_version integer,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'replaced')),
  decided_by uuid references public.users(id) on delete restrict,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default clock_timestamp(),
  check (decided_by <> user_id and decided_by <> requested_by),
  check ((status in ('approved', 'rejected')) = (decided_by is not null)),
  check ((entry_id is null) = (base_version is null))
);

create table if not exists public.work_audit_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  actor_id uuid not null references public.users(id) on delete restrict,
  user_id uuid not null references public.users(id) on delete restrict,
  entry_id uuid references public.work_entries(id) on delete restrict,
  request_id uuid references public.work_edit_requests(id) on delete restrict,
  action text not null,
  reason text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists work_projects_name_key on public.work_projects (organization_id, owner_user_id, lower(btrim(name)));
create unique index if not exists work_entries_one_running on public.work_entries (user_id) where ended_at is null;
create unique index if not exists work_segments_one_open on public.work_segments (entry_id) where ended_at is null;
create unique index if not exists work_idle_blocks_one_open on public.work_idle_blocks (entry_id) where ended_at is null;
create unique index if not exists work_edit_requests_one_pending on public.work_edit_requests (entry_id) where status = 'pending';
create index if not exists work_entries_user_idx on public.work_entries (user_id, started_at);
create index if not exists work_entries_org_idx on public.work_entries (organization_id, started_at);
create index if not exists work_segments_entry_idx on public.work_segments (entry_id, started_at);
create index if not exists work_tasks_segment_idx on public.work_tasks (segment_id);
create index if not exists work_idle_blocks_entry_idx on public.work_idle_blocks (entry_id, started_at);
create index if not exists work_edit_requests_org_idx on public.work_edit_requests (organization_id, status, created_at);
create index if not exists work_audit_log_user_idx on public.work_audit_log (user_id, created_at);

-- Internal helpers. Nobody but the functions in this file can call them.

create or replace function public.work_actor(p_actor uuid)
returns public.users
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users;
begin
  select * into v_user from users where id = p_actor;
  if not found then
    raise exception 'Not signed in';
  end if;
  return v_user;
end;
$$;

create or replace function public.work_tracks_time(p_user public.users)
returns boolean
language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(p_user.permissions #> '{functionalRoles,tracksTime}' = 'true'::jsonb, false);
$$;

create or replace function public.work_check_project(p_project_id uuid, p_user_id uuid, p_organization_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_project_id is not null and not exists (
    select 1 from work_projects
    where id = p_project_id and owner_user_id = p_user_id and organization_id = p_organization_id
  ) then
    raise exception 'Project not found for this person';
  end if;
end;
$$;

create or replace function public.work_insert_task(p_segment_id uuid, p_description text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if coalesce(p_description, '') !~ '\S' then
    raise exception 'Describe the task';
  end if;
  if char_length(btrim(p_description)) > 500 then
    raise exception 'Task descriptions can be up to 500 characters';
  end if;
  insert into work_tasks (segment_id, description) values (p_segment_id, btrim(p_description));
end;
$$;

create or replace function public.work_entry_snapshot(p_entry_id uuid)
returns jsonb
language sql security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', e.id, 'organization_id', e.organization_id, 'user_id', e.user_id, 'source', e.source,
    'started_at', e.started_at, 'ended_at', e.ended_at, 'end_reason', e.end_reason,
    'idle_limit_minutes', e.idle_limit_minutes, 'version', e.version,
    'segments', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id, 'project_id', s.project_id, 'project_name', p.name,
        'started_at', s.started_at, 'ended_at', s.ended_at,
        'tasks', (select coalesce(jsonb_agg(t.description order by t.created_at, t.id), '[]') from work_tasks t where t.segment_id = s.id)
      ) order by s.started_at, s.ended_at), '[]')
      from work_segments s left join work_projects p on p.id = s.project_id
      where s.entry_id = e.id
    ),
    'idle_blocks', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', b.id, 'started_at', b.started_at, 'ended_at', b.ended_at, 'decision', b.decision, 'reason', b.reason
      ) order by b.started_at), '[]')
      from work_idle_blocks b where b.entry_id = e.id
    )
  )
  from work_entries e where e.id = p_entry_id;
$$;

create or replace function public.work_timer_close(p_entry_id uuid, p_at timestamptz, p_reason text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update work_segments set ended_at = p_at where entry_id = p_entry_id and ended_at is null;
  update work_idle_blocks set ended_at = p_at where entry_id = p_entry_id and ended_at is null;
  update work_entries set ended_at = p_at, end_reason = p_reason where id = p_entry_id;
end;
$$;

-- Takes the person's lock, then reads the clock, so waiting callers see the
-- winner's changes and a time that is never earlier. Returns that time.
create or replace function public.work_timer_settle(p_user_id uuid)
returns timestamptz
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_now timestamptz;
  v_entry work_entries;
  v_segment_start timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('work_timer:' || p_user_id::text, 0));
  v_now := clock_timestamp();

  select * into v_entry from work_entries where user_id = p_user_id and ended_at is null;
  if found and v_entry.last_contact_at <= v_now - interval '10 minutes' then
    -- A switch made on a phone can be later than the computer's last contact.
    select started_at into v_segment_start from work_segments where entry_id = v_entry.id and ended_at is null;
    perform work_timer_close(v_entry.id, greatest(v_entry.last_contact_at, v_segment_start), 'lost_contact');
  end if;
  return v_now;
end;
$$;

-- The one formula for hours: segment length minus overlapping idle time that
-- was not kept. One row per segment per Hawaii day. A null person or
-- organization means all of them.
create or replace function public.work_hours_rows(
  p_user_id uuid, p_organization_id uuid, p_from date, p_to date, p_now timestamptz
)
returns table (
  entry_id uuid, segment_id uuid, user_id uuid, project_id uuid, running boolean, work_date date,
  started_at timestamptz, ended_at timestamptz,
  seconds integer, kept_idle_seconds integer, unanswered_idle_seconds integer
)
language sql security definer set search_path = public, pg_temp
as $$
  select e.id, s.id, e.user_id, s.project_id, e.ended_at is null, piece.work_date,
    piece.starts, piece.ends,
    round(extract(epoch from piece.ends - piece.starts - idle.excluded))::integer,
    round(extract(epoch from idle.kept))::integer,
    round(extract(epoch from idle.unanswered))::integer
  from work_entries e
  join work_segments s on s.entry_id = e.id
  cross join lateral generate_series(
    greatest((s.started_at at time zone 'Pacific/Honolulu')::date, p_from)::timestamp,
    least((coalesce(s.ended_at, p_now) at time zone 'Pacific/Honolulu')::date, p_to)::timestamp,
    interval '1 day'
  ) as days(day)
  cross join lateral (
    select days.day::date as work_date,
      greatest(s.started_at, days.day at time zone 'Pacific/Honolulu') as starts,
      least(coalesce(s.ended_at, p_now), (days.day + interval '1 day') at time zone 'Pacific/Honolulu') as ends
  ) piece
  cross join lateral (
    select
      coalesce(sum(part.length) filter (where part.decision is distinct from 'keep'), interval '0') as excluded,
      coalesce(sum(part.length) filter (where part.decision = 'keep'), interval '0') as kept,
      coalesce(sum(part.length) filter (where part.decision is null), interval '0') as unanswered
    from (
      select b.decision, least(coalesce(b.ended_at, p_now), piece.ends) - greatest(b.started_at, piece.starts) as length
      from work_idle_blocks b
      where b.entry_id = e.id and b.started_at < piece.ends and coalesce(b.ended_at, p_now) > piece.starts
    ) part
  ) idle
  where (p_user_id is null or e.user_id = p_user_id)
    and (p_organization_id is null or e.organization_id = p_organization_id)
    and piece.ends > piece.starts;
$$;

-- Makes one change to a finished entry, or adds one. The caller holds the
-- person's lock and has checked who may do this. Returns the entry's id.
create or replace function public.work_edit_apply(
  p_user_id uuid, p_organization_id uuid, p_entry_id uuid, p_proposed jsonb, p_reason text, p_now timestamptz
)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_kind text := p_proposed ->> 'kind';
  v_entry work_entries;
  v_entry_id uuid := p_entry_id;
  v_start timestamptz;
  v_end timestamptz;
  v_project_id uuid;
  v_segment_id uuid;
  v_task text;
begin
  if v_kind is null or v_kind not in ('add_entry', 'change_times', 'change_project', 'change_idle') then
    raise exception 'Unknown kind of change';
  end if;
  if (v_kind = 'add_entry') <> (p_entry_id is null) then
    raise exception 'This kind of change does not match the entry';
  end if;

  if p_entry_id is not null then
    select * into v_entry from work_entries
    where id = p_entry_id and user_id = p_user_id and organization_id = p_organization_id;
    if not found then
      raise exception 'Entry not found';
    end if;
    if v_entry.ended_at is null then
      raise exception 'Stop the timer before changing this entry';
    end if;
  end if;

  if v_kind in ('add_entry', 'change_times') then
    if coalesce(p_proposed ->> 'started_at', '') !~ '^\d{4}-.*(Z|[+-]\d\d:\d\d)$'
       or coalesce(p_proposed ->> 'ended_at', '') !~ '^\d{4}-.*(Z|[+-]\d\d:\d\d)$' then
      raise exception 'Start and end times are required, with a time zone';
    end if;
    v_start := (p_proposed ->> 'started_at')::timestamptz;
    v_end := (p_proposed ->> 'ended_at')::timestamptz;
    if v_end <= v_start then
      raise exception 'The end must be after the start';
    end if;
    if v_end > p_now then
      raise exception 'Time cannot be in the future';
    end if;
    -- A longer entry, such as a timer left on over a weekend, may still be shortened.
    if v_end - v_start > greatest(interval '24 hours', v_entry.ended_at - v_entry.started_at) then
      raise exception 'An entry can be up to 24 hours long';
    end if;
    if exists (
      select 1 from work_entries
      where user_id = p_user_id and id is distinct from p_entry_id
        and tstzrange(started_at, ended_at) && tstzrange(v_start, v_end)
    ) then
      raise exception 'This overlaps another entry';
    end if;
  end if;

  if v_kind in ('add_entry', 'change_project') then
    if not p_proposed ? 'project_id' then
      raise exception 'Choose a project or internal work';
    end if;
    v_project_id := (p_proposed ->> 'project_id')::uuid;
    perform work_check_project(v_project_id, p_user_id, p_organization_id);
  end if;

  if v_kind = 'add_entry' then
    if jsonb_typeof(p_proposed -> 'tasks') is distinct from 'array' or p_proposed -> 'tasks' = '[]' then
      raise exception 'Describe the task';
    end if;
    insert into work_entries (organization_id, user_id, source, started_at, ended_at, end_reason)
    values (p_organization_id, p_user_id, 'manual', v_start, v_end, 'manual')
    returning id into v_entry_id;
    insert into work_segments (entry_id, project_id, started_at, ended_at)
    values (v_entry_id, v_project_id, v_start, v_end)
    returning id into v_segment_id;
    for v_task in select jsonb_array_elements_text(p_proposed -> 'tasks') loop
      perform work_insert_task(v_segment_id, v_task);
    end loop;
    return v_entry_id;
  end if;

  if v_kind = 'change_times' then
    -- An entry that lost contact at once has no length, so it only needs to be inside the new times.
    if v_entry.started_at = v_entry.ended_at then
      if v_entry.started_at not between v_start and v_end then
        raise exception 'The new times must overlap the original entry';
      end if;
    else
      if v_start >= v_entry.ended_at or v_end <= v_entry.started_at then
        raise exception 'The new times must overlap the original entry';
      end if;
      delete from work_segments where entry_id = p_entry_id and (ended_at <= v_start or started_at >= v_end);
    end if;
    update work_segments set started_at = v_start where id = (
      select id from work_segments where entry_id = p_entry_id order by started_at, ended_at limit 1
    );
    update work_segments set ended_at = v_end where id = (
      select id from work_segments where entry_id = p_entry_id order by started_at desc, ended_at desc limit 1
    );
    delete from work_idle_blocks where entry_id = p_entry_id and (ended_at <= v_start or started_at >= v_end);
    update work_idle_blocks
    set started_at = greatest(started_at, v_start), ended_at = least(ended_at, v_end)
    where entry_id = p_entry_id;
    update work_entries set started_at = v_start, ended_at = v_end where id = p_entry_id;

  elsif v_kind = 'change_project' then
    update work_segments set project_id = v_project_id
    where id = (p_proposed ->> 'segment_id')::uuid and entry_id = p_entry_id;
    if not found then
      raise exception 'That part of the entry was not found';
    end if;

  else
    if coalesce(p_proposed ->> 'decision', '') not in ('keep', 'discard') then
      raise exception 'Choose keep or discard';
    end if;
    update work_idle_blocks
    set decision = p_proposed ->> 'decision', reason = p_reason, decided_at = p_now
    where id = (p_proposed ->> 'block_id')::uuid and entry_id = p_entry_id;
    if not found then
      raise exception 'Idle time not found';
    end if;
  end if;

  update work_entries set version = version + 1 where id = p_entry_id;
  return p_entry_id;
end;
$$;

-- Functions the server calls.

create or replace function public.work_timer_state(p_actor uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_today date := (v_now at time zone 'Pacific/Honolulu')::date;
  v_running jsonb;
  v_needs_task jsonb;
  v_idle jsonb;
begin
  select work_entry_snapshot(id) || jsonb_build_object('last_contact_at', last_contact_at) into v_running
  from work_entries where user_id = p_actor and ended_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'segment_id', s.id, 'entry_id', e.id, 'project_id', s.project_id, 'project_name', p.name,
    'started_at', s.started_at, 'ended_at', s.ended_at
  ) order by s.started_at), '[]') into v_needs_task
  from work_entries e
  join work_segments s on s.entry_id = e.id
  left join work_projects p on p.id = s.project_id
  where e.user_id = p_actor and s.ended_at > s.started_at
    and not exists (select 1 from work_tasks t where t.segment_id = s.id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'block_id', b.id, 'entry_id', e.id, 'started_at', b.started_at, 'ended_at', b.ended_at
  ) order by b.started_at), '[]') into v_idle
  from work_entries e join work_idle_blocks b on b.entry_id = e.id
  where e.user_id = p_actor and b.ended_at > b.started_at and b.decision is null;

  return jsonb_build_object(
    'now', v_now,
    'tracks_time', work_tracks_time(v_user),
    'unfinished', v_running is not null or v_needs_task <> '[]' or v_idle <> '[]',
    'running', v_running,
    'needs_task', v_needs_task,
    'idle_questions', v_idle,
    'today_seconds', (select coalesce(sum(seconds), 0) from work_hours_rows(p_actor, null, v_today, v_today, v_now))
  );
end;
$$;

create or replace function public.work_timer_start(p_actor uuid, p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry work_entries;
begin
  if not work_tracks_time(v_user) then
    raise exception 'Time tracking is not turned on for you';
  end if;
  if v_user.organization_id is null then
    raise exception 'No organization found';
  end if;
  if exists (select 1 from work_entries where user_id = p_actor and ended_at is null) then
    raise exception 'A timer is already running';
  end if;
  perform work_check_project(p_project_id, p_actor, v_user.organization_id);

  insert into work_entries (organization_id, user_id, source, idle_limit_minutes, started_at, last_contact_at, contact_token)
  values (
    v_user.organization_id, p_actor, 'timer',
    coalesce((select idle_limit_minutes from work_timer_settings where organization_id = v_user.organization_id), 10),
    v_now, v_now, gen_random_uuid()
  )
  returning * into v_entry;
  insert into work_segments (entry_id, project_id, started_at) values (v_entry.id, p_project_id, v_now);

  return jsonb_build_object('entry', work_entry_snapshot(v_entry.id), 'contact_token', v_entry.contact_token);
end;
$$;

-- Refusals are returned, not raised, so a lost-contact stop made here is kept.
create or replace function public.work_timer_heartbeat(p_actor uuid, p_token uuid, p_user_state text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry work_entries;
begin
  if p_user_state is null or p_user_state not in ('active', 'idle') then
    raise exception 'Unknown user state';
  end if;
  select * into v_entry from work_entries where user_id = p_actor and ended_at is null;
  if not found then
    return jsonb_build_object('accepted', false, 'reason', 'not_running');
  end if;
  if not work_tracks_time(v_user) then
    return jsonb_build_object('accepted', false, 'reason', 'tracking_off', 'entry_id', v_entry.id);
  end if;
  if v_entry.contact_token is distinct from p_token then
    return jsonb_build_object('accepted', false, 'reason', 'other_computer', 'entry_id', v_entry.id);
  end if;

  update work_entries
  set last_contact_at = v_now,
      max_contact_gap_seconds = greatest(max_contact_gap_seconds, floor(extract(epoch from v_now - last_contact_at))::integer)
  where id = v_entry.id;

  if p_user_state = 'active' then
    update work_idle_blocks set ended_at = v_now where entry_id = v_entry.id and ended_at is null;
  elsif not exists (select 1 from work_idle_blocks where entry_id = v_entry.id and ended_at is null) then
    insert into work_idle_blocks (entry_id, started_at)
    values (v_entry.id, greatest(
      v_now - make_interval(mins => v_entry.idle_limit_minutes),
      v_entry.started_at,
      (select max(ended_at) from work_idle_blocks where entry_id = v_entry.id)
    ));
  end if;

  return jsonb_build_object('accepted', true, 'entry_id', v_entry.id, 'now', v_now);
end;
$$;

create or replace function public.work_timer_switch(p_actor uuid, p_project_id uuid, p_task text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry work_entries;
  v_segment work_segments;
begin
  select * into v_entry from work_entries where user_id = v_user.id and ended_at is null;
  if not found then
    raise exception 'No timer is running';
  end if;
  select * into v_segment from work_segments where entry_id = v_entry.id and ended_at is null;
  if v_segment.project_id is not distinct from p_project_id then
    raise exception 'The timer is already on this project';
  end if;
  perform work_check_project(p_project_id, p_actor, v_entry.organization_id);
  if coalesce(p_task, '') ~ '\S' or not exists (select 1 from work_tasks where segment_id = v_segment.id) then
    perform work_insert_task(v_segment.id, p_task);
  end if;

  update work_segments set ended_at = v_now where id = v_segment.id;
  insert into work_segments (entry_id, project_id, started_at) values (v_entry.id, p_project_id, v_now);
  return work_entry_snapshot(v_entry.id);
end;
$$;

create or replace function public.work_timer_stop(p_actor uuid, p_task text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry_id uuid;
  v_segment_id uuid;
begin
  select e.id, s.id into v_entry_id, v_segment_id
  from work_entries e join work_segments s on s.entry_id = e.id and s.ended_at is null
  where e.user_id = v_user.id and e.ended_at is null;
  if not found then
    raise exception 'No timer is running';
  end if;
  if coalesce(p_task, '') ~ '\S' or not exists (select 1 from work_tasks where segment_id = v_segment_id) then
    perform work_insert_task(v_segment_id, p_task);
  end if;
  perform work_timer_close(v_entry_id, v_now, 'stopped');
  return work_entry_snapshot(v_entry_id);
end;
$$;

create or replace function public.work_timer_add_task(p_actor uuid, p_segment_id uuid, p_description text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry work_entries;
  v_segment_end timestamptz;
  v_before jsonb;
begin
  select s.ended_at into v_segment_end
  from work_segments s join work_entries e on e.id = s.entry_id
  where s.id = p_segment_id and e.user_id = v_user.id;
  if not found then
    raise exception 'That part of the entry was not found';
  end if;
  if v_segment_end is not null and exists (select 1 from work_tasks where segment_id = p_segment_id) then
    raise exception 'Finished time already has a task';
  end if;

  select e.* into v_entry from work_entries e join work_segments s on s.entry_id = e.id where s.id = p_segment_id;
  v_before := work_entry_snapshot(v_entry.id);
  perform work_insert_task(p_segment_id, p_description);
  if v_segment_end is not null then
    insert into work_audit_log (organization_id, actor_id, user_id, entry_id, action, before, after, created_at)
    values (v_entry.organization_id, p_actor, p_actor, v_entry.id, 'task_added', v_before, work_entry_snapshot(v_entry.id), v_now);
  end if;
  return work_entry_snapshot(v_entry.id);
end;
$$;

create or replace function public.work_timer_resolve_idle(p_actor uuid, p_block_id uuid, p_decision text, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_entry work_entries;
  v_block work_idle_blocks;
  v_before jsonb;
begin
  if p_decision is null or p_decision not in ('keep', 'discard') then
    raise exception 'Choose keep or discard';
  end if;
  if p_decision = 'keep' and coalesce(p_reason, '') !~ '\S' then
    raise exception 'Give a reason to keep idle time';
  end if;
  select b.* into v_block
  from work_idle_blocks b join work_entries e on e.id = b.entry_id
  where b.id = p_block_id and e.user_id = v_user.id;
  if not found then
    raise exception 'Idle time not found';
  end if;
  if v_block.ended_at is null then
    raise exception 'This idle time has not ended yet';
  end if;
  if v_block.decision is not null then
    raise exception 'This idle time was already answered';
  end if;

  select * into v_entry from work_entries where id = v_block.entry_id;
  v_before := work_entry_snapshot(v_entry.id);
  update work_idle_blocks set decision = p_decision, reason = p_reason, decided_at = v_now where id = p_block_id;
  update work_entries set version = version + 1 where id = v_entry.id;
  insert into work_audit_log (organization_id, actor_id, user_id, entry_id, action, reason, before, after, created_at)
  values (v_entry.organization_id, p_actor, p_actor, v_entry.id, 'idle_answered', p_reason, v_before, work_entry_snapshot(v_entry.id), v_now);
  return work_entry_snapshot(v_entry.id);
end;
$$;

create or replace function public.work_edit_request(
  p_actor uuid, p_entry_id uuid, p_base_version integer, p_proposed jsonb, p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz := work_timer_settle(p_actor);
  v_organization_id uuid := v_user.organization_id;
  v_version integer;
  v_before jsonb;
  v_preview jsonb;
  v_request_id uuid;
begin
  if not work_tracks_time(v_user) then
    raise exception 'Time tracking is not turned on for you';
  end if;
  if coalesce(p_reason, '') !~ '\S' then
    raise exception 'Give a reason for the change';
  end if;
  if p_entry_id is not null then
    select organization_id, version into v_organization_id, v_version
    from work_entries where id = p_entry_id and user_id = p_actor;
    if not found then
      raise exception 'Entry not found';
    end if;
    if v_version is distinct from p_base_version then
      raise exception 'This entry has changed. Reload and try again';
    end if;
    v_before := work_entry_snapshot(p_entry_id);
  end if;
  if v_organization_id is null then
    raise exception 'No organization found';
  end if;

  -- Try the change and undo it: an invalid request is refused now, by the same rules that approval uses.
  begin
    v_preview := work_entry_snapshot(work_edit_apply(p_actor, v_organization_id, p_entry_id, p_proposed, p_reason, v_now));
    raise exception using errcode = 'WT001', message = 'undo preview';
  exception when sqlstate 'WT001' then
    null;
  end;

  update work_edit_requests set status = 'replaced', decided_at = v_now
  where entry_id = p_entry_id and status = 'pending';
  insert into work_edit_requests (organization_id, user_id, requested_by, entry_id, reason, before, proposed, base_version, created_at)
  values (v_organization_id, p_actor, p_actor, p_entry_id, p_reason, v_before, p_proposed, v_version, v_now)
  returning id into v_request_id;
  insert into work_audit_log (organization_id, actor_id, user_id, entry_id, request_id, action, reason, before, after, created_at)
  values (v_organization_id, p_actor, p_actor, p_entry_id, v_request_id, 'edit_requested', p_reason, v_before, v_preview, v_now);
  return jsonb_build_object('request_id', v_request_id, 'before', v_before, 'after', v_preview);
end;
$$;

create or replace function public.work_edit_decide(p_actor uuid, p_request_id uuid, p_approve boolean, p_note text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz;
  v_person uuid;
  v_request work_edit_requests;
  v_version integer;
  v_entry_id uuid;
  v_before jsonb;
  v_after jsonb;
begin
  if p_approve is null then
    raise exception 'Choose approve or reject';
  end if;
  select user_id into v_person from work_edit_requests where id = p_request_id and organization_id = v_user.organization_id;
  if not found or v_user.role is distinct from 'admin' then
    raise exception 'Request not found';
  end if;
  if v_person = p_actor then
    raise exception 'You cannot decide your own request';
  end if;

  v_now := work_timer_settle(v_person);
  select * into v_request from work_edit_requests where id = p_request_id;
  if v_request.status <> 'pending' then
    raise exception 'This request was already decided or replaced';
  end if;
  v_entry_id := v_request.entry_id;

  if p_approve then
    if v_entry_id is not null then
      select version into v_version from work_entries where id = v_entry_id;
      if v_version is distinct from v_request.base_version then
        raise exception 'This entry has changed since the request. Ask for a new request';
      end if;
      v_before := work_entry_snapshot(v_entry_id);
    end if;
    v_entry_id := work_edit_apply(v_person, v_request.organization_id, v_entry_id, v_request.proposed, v_request.reason, v_now);
    v_after := work_entry_snapshot(v_entry_id);
  end if;

  update work_edit_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = p_actor, decided_at = v_now, decision_note = p_note
  where id = p_request_id;
  insert into work_audit_log (organization_id, actor_id, user_id, entry_id, request_id, action, reason, before, after, created_at)
  values (v_request.organization_id, p_actor, v_person, v_entry_id, p_request_id,
    case when p_approve then 'edit_approved' else 'edit_rejected' end, p_note, v_before, v_after, v_now);
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'entry', v_after);
end;
$$;

create or replace function public.work_entry_admin_edit(
  p_actor uuid, p_user_id uuid, p_entry_id uuid, p_base_version integer, p_proposed jsonb, p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_now timestamptz;
  v_version integer;
  v_entry_id uuid;
  v_before jsonb;
  v_after jsonb;
begin
  if v_user.role is distinct from 'admin' or v_user.organization_id is null then
    raise exception 'Only admins can edit other people''s time';
  end if;
  if p_user_id = p_actor then
    raise exception 'You cannot edit your own time. Send a request instead';
  end if;
  if coalesce(p_reason, '') !~ '\S' then
    raise exception 'Give a reason for the change';
  end if;

  v_now := work_timer_settle(p_user_id);
  if p_entry_id is null then
    if not exists (select 1 from users where id = p_user_id and organization_id = v_user.organization_id) then
      raise exception 'Person not found';
    end if;
  else
    select version into v_version from work_entries
    where id = p_entry_id and user_id = p_user_id and organization_id = v_user.organization_id;
    if not found then
      raise exception 'Entry not found';
    end if;
    if v_version is distinct from p_base_version then
      raise exception 'This entry has changed. Reload and try again';
    end if;
    v_before := work_entry_snapshot(p_entry_id);
  end if;

  v_entry_id := work_edit_apply(p_user_id, v_user.organization_id, p_entry_id, p_proposed, p_reason, v_now);
  v_after := work_entry_snapshot(v_entry_id);
  insert into work_audit_log (organization_id, actor_id, user_id, entry_id, action, reason, before, after, created_at)
  values (v_user.organization_id, p_actor, p_user_id, v_entry_id, 'admin_edited', p_reason, v_before, v_after, v_now);
  return v_after;
end;
$$;

-- Hours in the actor's organization; a null person means everyone, for admins.
-- p_all_organizations covers all of the actor's own time, and has no effect on
-- anyone else's. Running entries are listed apart and never counted.
create or replace function public.work_hours_report(
  p_actor uuid, p_user_id uuid, p_from date, p_to date, p_all_organizations boolean default false
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user users := work_actor(p_actor);
  v_own boolean := p_user_id is not distinct from p_actor;
  v_organization_id uuid;
  v_person uuid;
  v_now timestamptz;
  v_rows jsonb;
  v_total bigint;
  v_running jsonb;
begin
  if v_user.role is distinct from 'admin' then
    if not v_own then
      raise exception 'You can only see your own hours';
    end if;
    if not work_tracks_time(v_user) and not (work_timer_state(p_actor) ->> 'unfinished')::boolean then
      raise exception 'Time tracking is not turned on for you';
    end if;
  end if;
  if not (v_own and p_all_organizations) then
    if v_user.organization_id is null then
      raise exception 'No organization found';
    end if;
    v_organization_id := v_user.organization_id;
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose a date range of up to a year';
  end if;

  -- One fixed order, so two reports cannot block each other.
  for v_person in
    select user_id from work_entries
    where ended_at is null
      and (p_user_id is null or user_id = p_user_id)
      and (v_organization_id is null or organization_id = v_organization_id)
    order by user_id
  loop
    perform work_timer_settle(v_person);
  end loop;
  v_now := clock_timestamp();

  select coalesce(jsonb_agg(jsonb_build_object(
      'entry_id', r.entry_id, 'segment_id', r.segment_id, 'user_id', r.user_id, 'person', u.display_name,
      'date', r.work_date, 'project_id', r.project_id, 'project_name', p.name,
      'started_at', r.started_at, 'ended_at', r.ended_at,
      'seconds', r.seconds, 'hours', round(r.seconds / 3600.0, 4),
      'kept_idle_seconds', r.kept_idle_seconds, 'unanswered_idle_seconds', r.unanswered_idle_seconds,
      'tasks', tasks.list, 'source', e.source, 'version', e.version,
      'flags', to_jsonb(array_remove(array[
        case when e.end_reason = 'lost_contact' then 'lost_contact' end,
        case when tasks.list = '[]' then 'needs_task' end,
        case when r.unanswered_idle_seconds > 0 then 'idle_unanswered' end,
        case when r.kept_idle_seconds > 0 then 'idle_kept' end,
        case when exists (select 1 from work_edit_requests q where q.entry_id = e.id and q.status = 'pending') then 'pending_request' end
      ], null))
    ) order by u.display_name, r.user_id, r.started_at), '[]'),
    coalesce(sum(r.seconds), 0)
  into v_rows, v_total
  from work_hours_rows(p_user_id, v_organization_id, p_from, p_to, v_now) r
  join work_entries e on e.id = r.entry_id
  join users u on u.id = r.user_id
  left join work_projects p on p.id = r.project_id
  cross join lateral (
    select coalesce(jsonb_agg(t.description order by t.created_at, t.id), '[]') as list
    from work_tasks t where t.segment_id = r.segment_id
  ) tasks
  where not r.running;

  select coalesce(jsonb_agg(jsonb_build_object(
    'entry_id', e.id, 'user_id', e.user_id, 'person', u.display_name, 'started_at', e.started_at
  ) order by u.display_name, e.user_id), '[]') into v_running
  from work_entries e join users u on u.id = e.user_id
  where e.ended_at is null
    and (p_user_id is null or e.user_id = p_user_id)
    and (v_organization_id is null or e.organization_id = v_organization_id);

  return jsonb_build_object('rows', v_rows, 'total_seconds', v_total, 'running', v_running);
end;
$$;

-- Supabase grants new tables and functions to every API role by default, the
-- service role included, so everything is revoked first.
do $$
declare
  v_table text;
  v_function regprocedure;
begin
  foreach v_table in array array[
    'work_timer_settings', 'work_projects', 'work_entries', 'work_segments',
    'work_tasks', 'work_idle_blocks', 'work_edit_requests', 'work_audit_log'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_table);
    execute format('grant select on public.%I to service_role', v_table);
  end loop;

  foreach v_function in array array[
    'public.work_actor(uuid)',
    'public.work_tracks_time(public.users)',
    'public.work_check_project(uuid,uuid,uuid)',
    'public.work_insert_task(uuid,text)',
    'public.work_entry_snapshot(uuid)',
    'public.work_timer_close(uuid,timestamptz,text)',
    'public.work_timer_settle(uuid)',
    'public.work_hours_rows(uuid,uuid,date,date,timestamptz)',
    'public.work_edit_apply(uuid,uuid,uuid,jsonb,text,timestamptz)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', v_function);
  end loop;

  foreach v_function in array array[
    'public.work_timer_state(uuid)',
    'public.work_timer_start(uuid,uuid)',
    'public.work_timer_heartbeat(uuid,uuid,text)',
    'public.work_timer_switch(uuid,uuid,text)',
    'public.work_timer_stop(uuid,text)',
    'public.work_timer_add_task(uuid,uuid,text)',
    'public.work_timer_resolve_idle(uuid,uuid,text,text)',
    'public.work_edit_request(uuid,uuid,integer,jsonb,text)',
    'public.work_edit_decide(uuid,uuid,boolean,text)',
    'public.work_entry_admin_edit(uuid,uuid,uuid,integer,jsonb,text)',
    'public.work_hours_report(uuid,uuid,date,date,boolean)'
  ]::regprocedure[] loop
    execute format('revoke all on function %s from public, anon, authenticated', v_function);
    execute format('grant execute on function %s to service_role', v_function);
  end loop;
end;
$$;

-- Settings and projects are plain rows. A project never changes owner or organization.
grant insert, update on public.work_timer_settings to service_role;
grant insert, update (name) on public.work_projects to service_role;

commit;
