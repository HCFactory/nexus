-- Made-up people and helpers for the work timer tests.
create schema wt;
create extension dblink schema wt;

create table wt.ids (name text primary key, id uuid not null default gen_random_uuid());
insert into wt.ids (name) values
  ('org_a'), ('org_b'),
  ('tracker'), ('nontracker'), ('admin_tracker'), ('admin'), ('other'), ('admin_b'),
  ('p1'), ('p2'), ('p_org_b'), ('p_other'), ('p_admin');

create function wt.id(p_name text) returns uuid language sql stable as
  $$ select id from wt.ids where name = p_name $$;

insert into public.organizations (id, name) values (wt.id('org_a'), 'Test A'), (wt.id('org_b'), 'Test B');

create temp table people (name text, role text, org text, tracks boolean);
insert into people values
  ('tracker', 'user', 'org_a', true), ('nontracker', 'user', 'org_a', false),
  ('admin_tracker', 'admin', 'org_a', true), ('admin', 'admin', 'org_a', false),
  ('other', 'user', 'org_b', true), ('admin_b', 'admin', 'org_b', false);
insert into auth.users (id, email) select wt.id(name), name || '@example.test' from people;
insert into public.users (id, email, display_name, role, organization_id, permissions)
select wt.id(name), name || '@example.test', name, role::public.user_role, wt.id(org),
  jsonb_build_object('functionalRoles', jsonb_build_object('tracksTime', tracks), 'overrides', '{}'::jsonb)
from people
on conflict (id) do update set display_name = excluded.display_name, role = excluded.role,
  organization_id = excluded.organization_id, permissions = excluded.permissions;

insert into public.work_projects (id, organization_id, owner_user_id, name, created_by) values
  (wt.id('p1'), wt.id('org_a'), wt.id('tracker'), 'One', wt.id('tracker')),
  (wt.id('p2'), wt.id('org_a'), wt.id('tracker'), 'Two', wt.id('admin')),
  (wt.id('p_org_b'), wt.id('org_b'), wt.id('tracker'), 'In org B', wt.id('tracker')),
  (wt.id('p_other'), wt.id('org_b'), wt.id('other'), 'Other person', wt.id('other')),
  (wt.id('p_admin'), wt.id('org_a'), wt.id('admin_tracker'), 'Admin project', wt.id('admin_tracker'));

create function wt.ok(p_ok boolean, p_what text) returns void language plpgsql as $$
begin
  if p_ok is not true then raise exception 'FAILED: %', p_what; end if;
end $$;

create function wt.fails(p_sql text, p_message text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not ilike '%' || p_message || '%' then
      raise exception 'FAILED: expected "%", got "%" from %', p_message, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'FAILED: expected "%", but it was allowed: %', p_message, p_sql;
end $$;

create function wt.running(p_name text) returns public.work_entries language sql as
  $$ select e from public.work_entries e where user_id = wt.id(p_name) and ended_at is null $$;

-- Moves a person's running entry into the past, as if that much time had gone by in silence.
create function wt.back(p_name text, p_by interval) returns void language plpgsql as $$
declare v_id uuid := (wt.running(p_name)).id;
begin
  update public.work_entries set started_at = started_at - p_by, last_contact_at = last_contact_at - p_by where id = v_id;
  update public.work_segments set started_at = started_at - p_by, ended_at = ended_at - p_by where entry_id = v_id;
  update public.work_idle_blocks set started_at = started_at - p_by, ended_at = ended_at - p_by where entry_id = v_id;
end $$;

-- The same, but with the computer in contact until now.
create function wt.elapse(p_name text, p_by interval) returns void language plpgsql as $$
begin
  perform wt.back(p_name, p_by);
  update public.work_entries set last_contact_at = clock_timestamp() where id = (wt.running(p_name)).id;
end $$;

create function wt.beat(p_name text, p_state text) returns jsonb language sql as
  $$ select public.work_timer_heartbeat(wt.id(p_name), (wt.running(p_name)).contact_token, p_state) $$;

create function wt.add(p_from text, p_to text, p_project text default null, p_tasks jsonb default '["Task"]') returns jsonb language sql as $$
  select jsonb_build_object('kind', 'add_entry', 'started_at', p_from, 'ended_at', p_to, 'project_id', wt.id(p_project), 'tasks', p_tasks)
$$;

-- A finished entry on 2 March 2026, Hawaii time: 8-9 on One, 9-10 internal, 10-12 on Two.
-- Idle 8:30-9:30 (unanswered) and 11:00-11:30 (kept).
create function wt.three_part_entry() returns uuid language plpgsql as $$
declare v_id uuid;
begin
  insert into public.work_entries (organization_id, user_id, source, started_at, ended_at, end_reason, idle_limit_minutes, last_contact_at, contact_token)
  values (wt.id('org_a'), wt.id('tracker'), 'timer', '2026-03-02 08:00-10', '2026-03-02 12:00-10', 'stopped', 10, '2026-03-02 12:00-10', gen_random_uuid())
  returning id into v_id;
  with s as (
    insert into public.work_segments (entry_id, project_id, started_at, ended_at) values
      (v_id, wt.id('p1'), '2026-03-02 08:00-10', '2026-03-02 09:00-10'),
      (v_id, null, '2026-03-02 09:00-10', '2026-03-02 10:00-10'),
      (v_id, wt.id('p2'), '2026-03-02 10:00-10', '2026-03-02 12:00-10')
    returning id
  ) insert into public.work_tasks (segment_id, description) select id, 'Work' from s;
  insert into public.work_idle_blocks (entry_id, started_at, ended_at, decision, reason, decided_at) values
    (v_id, '2026-03-02 08:30-10', '2026-03-02 09:30-10', null, null, null),
    (v_id, '2026-03-02 11:00-10', '2026-03-02 11:30-10', 'keep', 'On a call', now());
  return v_id;
end $$;

create function wt.seconds(p_name text, p_from date default '2026-03-02', p_to date default '2026-03-02') returns bigint language sql as
  $$ select (public.work_hours_report(wt.id(p_name), wt.id(p_name), p_from, p_to) ->> 'total_seconds')::bigint $$;

grant usage on schema wt to postgres, service_role, authenticated;
grant select on wt.ids to postgres, service_role, authenticated;
