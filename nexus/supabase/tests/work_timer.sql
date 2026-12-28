-- Rules and access for the work timer. Run by run.sh, as the database owner.
-- Each part undoes itself, so parts do not depend on each other.

begin;
do $$
declare
  v_role text;
  v_table text;
  v_callable text[] := array[
    'work_timer_state', 'work_timer_start', 'work_timer_heartbeat', 'work_timer_switch', 'work_timer_stop',
    'work_timer_add_task', 'work_timer_resolve_idle', 'work_edit_request', 'work_edit_decide',
    'work_entry_admin_edit', 'work_hours_report'
  ];
  f record;
begin
  perform wt.ok((select count(*) = 8 and bool_and(relrowsecurity) from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'work\_%'), 'eight tables, all with row security');
  perform wt.ok(not exists (select 1 from pg_policies where schemaname = 'public' and tablename like 'work\_%'), 'no policies');

  for v_table in select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'work\_%' loop
    foreach v_role in array array['anon', 'authenticated'] loop
      perform wt.ok(not has_table_privilege(v_role, 'public.' || v_table, 'select, insert, update, delete, truncate, references, trigger, maintain')
        and not has_any_column_privilege(v_role, 'public.' || v_table, 'select, insert, update, references'), v_role || ' has nothing on ' || v_table);
    end loop;
    perform wt.ok(has_table_privilege('service_role', 'public.' || v_table, 'select'), 'service_role reads ' || v_table);
    perform wt.ok(not has_table_privilege('service_role', 'public.' || v_table, 'delete, truncate, references, trigger, maintain'), 'service_role cannot delete from ' || v_table);
    if v_table not in ('work_projects', 'work_timer_settings') then
      perform wt.ok(not has_any_column_privilege('service_role', 'public.' || v_table, 'insert, update'), 'service_role cannot write ' || v_table);
    end if;
  end loop;
  perform wt.ok(not has_column_privilege('service_role', 'public.work_projects', 'owner_user_id', 'update'), 'a project cannot change owner');

  for f in select oid, proname from pg_proc where pronamespace = 'public'::regnamespace and proname like 'work\_%' loop
    perform wt.ok(not has_function_privilege('anon', f.oid, 'execute') and not has_function_privilege('authenticated', f.oid, 'execute'), 'signed-in and anonymous clients cannot call ' || f.proname);
    perform wt.ok(has_function_privilege('service_role', f.oid, 'execute') = (f.proname = any (v_callable)), 'service_role access to ' || f.proname);
  end loop;
end $$;

set local role authenticated;
select wt.fails('select * from public.work_entries', 'permission denied');
select wt.fails('select public.work_timer_state(wt.id(''tracker''))', 'permission denied');
set local role service_role;
insert into public.work_timer_settings (organization_id, idle_limit_minutes) values (wt.id('org_a'), 5)
  on conflict (organization_id) do update set idle_limit_minutes = excluded.idle_limit_minutes;
update public.work_projects set name = 'Renamed' where id = wt.id('p1');
select wt.ok(public.work_timer_start(wt.id('tracker'), wt.id('p1')) ->> 'contact_token' is not null, 'the server can start a timer');
select wt.fails('update public.work_entries set started_at = started_at - interval ''1 hour''', 'permission denied');
select wt.fails('update public.work_edit_requests set status = ''approved''', 'permission denied');
select wt.fails('delete from public.work_audit_log', 'permission denied');
select wt.fails('insert into public.work_timer_settings (organization_id, idle_limit_minutes) values (wt.id(''org_b''), 61)', 'check constraint');
reset role;
rollback;
\echo ok - access: only the server, only through the functions

begin;
do $$
declare v jsonb; v_entry uuid;
begin
  perform wt.fails('select public.work_timer_start(wt.id(''nontracker''), null)', 'not turned on');
  perform wt.fails('select public.work_timer_start(wt.id(''admin''), null)', 'not turned on');
  perform wt.fails('select public.work_timer_start(gen_random_uuid(), null)', 'Not signed in');
  perform wt.fails('select public.work_timer_start(null, null)', 'Not signed in');
  perform wt.fails('select public.work_timer_start(wt.id(''tracker''), wt.id(''p_other''))', 'Project not found');
  perform wt.fails('select public.work_timer_start(wt.id(''tracker''), wt.id(''p_org_b''))', 'Project not found');
  perform wt.fails('select public.work_timer_stop(wt.id(''tracker''), ''x'')', 'No timer is running');

  perform public.work_timer_start(wt.id('tracker'), wt.id('p1'));
  v_entry := (wt.running('tracker')).id;
  perform wt.fails('select public.work_timer_start(wt.id(''tracker''), null)', 'already running');
  v := public.work_timer_state(wt.id('tracker'));
  perform wt.ok(v #>> '{running,id}' = v_entry::text and v::text not like '%token%', 'state shows the timer but not its token');

  perform wt.fails('select public.work_timer_switch(wt.id(''tracker''), null, '' '')', 'Describe the task');
  perform wt.fails('select public.work_timer_stop(wt.id(''tracker''), null)', 'Describe the task');
  perform wt.fails('select public.work_timer_stop(wt.id(''tracker''), repeat(''x'', 501))', '500 characters');
  perform wt.fails('select public.work_timer_switch(wt.id(''tracker''), wt.id(''p1''), ''x'')', 'already on this project');
  perform wt.fails('select public.work_timer_switch(wt.id(''tracker''), wt.id(''p_other''), ''x'')', 'Project not found');

  perform public.work_timer_switch(wt.id('tracker'), null, 'First');
  perform public.work_timer_add_task(wt.id('tracker'), (select id from public.work_segments where entry_id = v_entry and ended_at is null), 'Second');
  perform public.work_timer_switch(wt.id('tracker'), wt.id('p2'), null);
  perform public.work_timer_switch(wt.id('tracker'), wt.id('p1'), 'Third');
  v := public.work_timer_stop(wt.id('tracker'), 'Fourth');
  perform wt.ok(jsonb_array_length(v -> 'segments') = 4 and v ->> 'end_reason' = 'stopped', 'three switches make four parts');
  perform wt.ok((select bool_and(started_at = prev) from (
    select started_at, lag(ended_at, 1, started_at) over (order by started_at) prev from public.work_segments where entry_id = v_entry) s), 'no gap between parts');
  perform wt.ok((select sum(s.ended_at - s.started_at) = max(e.ended_at - e.started_at)
    from public.work_segments s join public.work_entries e on e.id = s.entry_id where e.id = v_entry), 'parts add up to the entry');
  perform wt.fails(format('select public.work_timer_add_task(wt.id(''tracker''), %L, ''More'')', v #>> '{segments,0,id}'), 'already has a task');
  perform wt.fails(format('select public.work_timer_add_task(wt.id(''other''), %L, ''More'')', v #>> '{segments,0,id}'), 'not found');
end $$;
rollback;
\echo ok - start, switch, stop and tasks

begin;
do $$
declare v jsonb; v_entry uuid; v_contact timestamptz;
begin
  perform public.work_timer_start(wt.id('tracker'), null);
  v_entry := (wt.running('tracker')).id;
  perform wt.elapse('tracker', '1 hour');
  update public.work_entries set last_contact_at = clock_timestamp() - interval '9 minutes 59 seconds' where id = v_entry;
  perform wt.ok((wt.beat('tracker', 'active') ->> 'accepted')::boolean, '9:59 of silence continues');
  perform wt.ok((select max_contact_gap_seconds >= 599 from public.work_entries where id = v_entry), 'the longest gap is recorded');

  perform wt.ok(public.work_timer_heartbeat(wt.id('tracker'), gen_random_uuid(), 'active') ->> 'reason' = 'other_computer', 'another computer does not count as contact');
  perform wt.fails('select wt.beat(''tracker'', ''asleep'')', 'Unknown user state');

  update public.work_entries set last_contact_at = clock_timestamp() - interval '10 minutes' where id = v_entry returning last_contact_at into v_contact;
  perform wt.ok(wt.beat('tracker', 'active') ->> 'reason' = 'not_running', '10:00 of silence stops');
  perform wt.ok((select ended_at = v_contact and end_reason = 'lost_contact' from public.work_entries where id = v_entry), 'stopped at the last contact');
  perform wt.ok((select ended_at = v_contact from public.work_segments where entry_id = v_entry), 'its last part ends there too');

  v := public.work_timer_state(wt.id('tracker'));
  perform wt.ok(v -> 'running' = 'null' and jsonb_array_length(v -> 'needs_task') = 1 and (v ->> 'unfinished')::boolean, 'flagged until a task is added');
  perform public.work_timer_add_task(wt.id('tracker'), (v #>> '{needs_task,0,segment_id}')::uuid, 'Added later');
  perform wt.ok(not (public.work_timer_state(wt.id('tracker')) ->> 'unfinished')::boolean, 'adding the task clears the flag');
  perform wt.ok(exists (select 1 from public.work_audit_log where entry_id = v_entry and action = 'task_added'), 'the late task is logged');

  -- A phone switches project 5 minutes after the computer went quiet, then nothing is heard.
  perform public.work_timer_start(wt.id('tracker'), wt.id('p1'));
  v_entry := (wt.running('tracker')).id;
  perform wt.back('tracker', '5 minutes');
  perform public.work_timer_switch(wt.id('tracker'), null, 'From phone');
  perform wt.back('tracker', '6 minutes');
  perform public.work_timer_state(wt.id('tracker'));
  perform wt.ok((select end_reason = 'lost_contact' and ended_at = (select max(started_at) from public.work_segments where entry_id = v_entry)
    from public.work_entries where id = v_entry), 'the entry ends no earlier than the switch');
end $$;
rollback;
\echo ok - lost contact

begin;
do $$
declare v jsonb; e public.work_entries; b public.work_idle_blocks; v_ended timestamptz;
begin
  perform public.work_timer_start(wt.id('tracker'), null);
  perform wt.beat('tracker', 'idle');
  e := wt.running('tracker');
  select * into b from public.work_idle_blocks where entry_id = e.id;
  perform wt.ok(b.started_at = e.started_at, 'idle never starts before the entry');
  perform wt.beat('tracker', 'idle');
  perform wt.fails(format('select public.work_timer_resolve_idle(wt.id(''tracker''), %L, ''discard'', null)', b.id), 'not ended');
  perform wt.beat('tracker', 'active');
  perform wt.ok((select count(*) = 1 and bool_and(ended_at is not null) from public.work_idle_blocks where entry_id = e.id), 'one block, closed on return');
  select ended_at into v_ended from public.work_idle_blocks where entry_id = e.id;
  perform wt.beat('tracker', 'idle');
  perform wt.ok((select started_at = v_ended from public.work_idle_blocks where entry_id = e.id and ended_at is null), 'idle never overlaps the previous block');
  perform wt.beat('tracker', 'active');

  insert into public.work_timer_settings (organization_id, idle_limit_minutes) values (wt.id('org_a'), 3);
  perform wt.elapse('tracker', '2 hours');
  perform wt.beat('tracker', 'idle');
  e := wt.running('tracker');
  perform wt.ok((select started_at = e.last_contact_at - interval '10 minutes' from public.work_idle_blocks where entry_id = e.id and ended_at is null), 'a running entry keeps its idle limit');
  perform wt.beat('tracker', 'active');
  select * into b from public.work_idle_blocks where entry_id = e.id order by started_at desc limit 1;

  perform wt.fails(format('select public.work_timer_resolve_idle(wt.id(''tracker''), %L, ''keep'', '' '')', b.id), 'reason');
  perform wt.fails(format('select public.work_timer_resolve_idle(wt.id(''other''), %L, ''discard'', null)', b.id), 'not found');
  perform public.work_timer_resolve_idle(wt.id('tracker'), b.id, 'keep', 'On a call');
  perform wt.fails(format('select public.work_timer_resolve_idle(wt.id(''tracker''), %L, ''discard'', null)', b.id), 'already answered');
  perform wt.ok((public.work_timer_stop(wt.id('tracker'), 'Done')) ->> 'ended_at' is not null, 'unanswered idle does not prevent stopping');

  perform public.work_timer_start(wt.id('tracker'), null);
  perform wt.ok((wt.running('tracker')).idle_limit_minutes = 3, 'the next entry uses the new limit');
  perform wt.back('tracker', '6 minutes');
  perform wt.beat('tracker', 'idle');
  perform public.work_timer_stop(wt.id('tracker'), 'Done');
  perform wt.ok(not exists (select 1 from public.work_idle_blocks where ended_at is null), 'stopping closes open idle time');
end $$;
rollback;

begin;
do $$
declare v jsonb; v_entry uuid; v_contact timestamptz;
begin
  -- Leaves, and the computer sleeps before the idle limit.
  perform public.work_timer_start(wt.id('tracker'), null);
  v_entry := (wt.running('tracker')).id;
  perform wt.elapse('tracker', '30 minutes');
  perform wt.back('tracker', '55 minutes');
  v_contact := (wt.running('tracker')).last_contact_at;
  v := public.work_timer_state(wt.id('tracker'));
  perform wt.ok(v -> 'running' = 'null' and v -> 'idle_questions' = '[]', 'slept before idle: stopped, nothing to answer');
  perform wt.ok((select ended_at = v_contact from public.work_entries where id = v_entry), 'stopped when it went to sleep');

  -- Leaves, pauses at the idle limit, then the computer sleeps.
  perform public.work_timer_start(wt.id('tracker'), null);
  v_entry := (wt.running('tracker')).id;
  perform wt.elapse('tracker', '30 minutes');
  perform wt.beat('tracker', 'idle');
  perform wt.elapse('tracker', '5 minutes');
  perform wt.back('tracker', '45 minutes');
  v_contact := (wt.running('tracker')).last_contact_at;
  v := public.work_timer_state(wt.id('tracker'));
  perform wt.ok(jsonb_array_length(v -> 'idle_questions') = 1 and (v #>> '{idle_questions,0,ended_at}')::timestamptz = v_contact, 'slept while idle: only the idle time before sleep can be kept');
end $$;
rollback;
\echo ok - idle time, alone and with sleep

begin;
do $$
declare v jsonb; v_block uuid;
begin
  perform public.work_timer_start(wt.id('tracker'), wt.id('p1'));
  perform wt.elapse('tracker', '30 minutes');
  perform wt.beat('tracker', 'idle');
  perform wt.beat('tracker', 'active');
  update public.users set permissions = jsonb_set(permissions, '{functionalRoles,tracksTime}', 'false') where id = wt.id('tracker');
  perform wt.ok(wt.beat('tracker', 'active') ->> 'reason' = 'tracking_off', 'heartbeats are refused once tracking is off');
  perform public.work_timer_stop(wt.id('tracker'), 'Last task');
  perform wt.fails('select public.work_timer_start(wt.id(''tracker''), null)', 'not turned on');
  v := public.work_timer_state(wt.id('tracker'));
  perform wt.ok((v ->> 'unfinished')::boolean and not (v ->> 'tracks_time')::boolean, 'an unanswered idle question is still open to them');
  perform wt.seconds('tracker');
  perform public.work_timer_resolve_idle(wt.id('tracker'), (v #>> '{idle_questions,0,block_id}')::uuid, 'discard', null);
  perform wt.fails('select wt.seconds(''tracker'')', 'not turned on');
  perform wt.fails('select public.work_edit_request(wt.id(''tracker''), null, null, ''{}'', ''x'')', 'not turned on');
end $$;
rollback;

begin;
do $$
declare v_entry uuid; v jsonb;
begin
  perform public.work_timer_start(wt.id('tracker'), wt.id('p1'));
  v_entry := (wt.running('tracker')).id;
  update public.users set organization_id = wt.id('org_b') where id = wt.id('tracker');
  perform wt.ok((wt.beat('tracker', 'active') ->> 'accepted')::boolean, 'the timer survives an organization change');
  perform wt.fails('select public.work_timer_switch(wt.id(''tracker''), wt.id(''p_org_b''), ''x'')', 'Project not found');
  perform public.work_timer_switch(wt.id('tracker'), wt.id('p2'), 'Before moving');
  perform wt.elapse('tracker', '1 hour');
  v := public.work_timer_stop(wt.id('tracker'), 'After moving');
  perform wt.ok(v ->> 'organization_id' = wt.id('org_a')::text, 'the entry stays in its organization');
  perform wt.fails(format('select public.work_edit_request(wt.id(''tracker''), %L, 1, jsonb_build_object(''kind'', ''change_project'', ''segment_id'', %L, ''project_id'', wt.id(''p_org_b'')), ''x'')', v_entry, v #>> '{segments,0,id}'), 'Project not found');
  perform wt.fails('select public.work_edit_request(wt.id(''tracker''), null, null, wt.add(''2026-03-02T08:00-10:00'', ''2026-03-02T09:00-10:00'', ''p1''), ''x'')', 'Project not found');
  v := public.work_edit_request(wt.id('tracker'), v_entry, 1, jsonb_build_object('kind', 'change_project', 'segment_id', v #>> '{segments,0,id}', 'project_id', null), 'Wrong project');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin_b''), %L, true, null)', v ->> 'request_id'), 'not found');
  perform public.work_edit_decide(wt.id('admin'), (v ->> 'request_id')::uuid, true, null);
  perform wt.ok((public.work_hours_report(wt.id('admin'), wt.id('tracker'), current_date - 2, current_date + 1) ->> 'total_seconds')::int > 0, 'its admins still see it');
  perform wt.ok(public.work_hours_report(wt.id('admin_b'), wt.id('tracker'), current_date - 2, current_date + 1) -> 'rows' = '[]', 'the new organization''s admins do not');
end $$;
rollback;
\echo ok - tracking turned off and organization changes

begin;
do $$
declare v jsonb; v_first uuid; v_second uuid; v_own uuid; v_entry uuid; v_proposed jsonb := wt.add('2026-03-02T08:00-10:00', '2026-03-02T10:00-10:00', 'p1');
begin
  perform wt.fails('select public.work_edit_request(wt.id(''tracker''), null, null, wt.add(''2026-03-02T08:00-10:00'', ''2026-03-02T09:00-10:00''), '' '')', 'reason');
  v := public.work_edit_request(wt.id('tracker'), null, null, v_proposed, 'Forgot the timer');
  v_first := (v ->> 'request_id')::uuid;
  perform wt.ok(v #>> '{after,segments,0,project_name}' = 'One' and not exists (select 1 from public.work_entries), 'a request previews the change without making it');
  perform wt.ok(wt.seconds('tracker') = 0, 'a pending request does not count');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''tracker''), %L, true, null)', v_first), 'not found');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''nontracker''), %L, true, null)', v_first), 'not found');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin_b''), %L, true, null)', v_first), 'not found');
  v := public.work_edit_decide(wt.id('admin'), v_first, true, 'Fine');
  v_entry := (v #>> '{entry,id}')::uuid;
  perform wt.ok(wt.seconds('tracker') = 7200, 'an approved request counts');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin''), %L, false, null)', v_first), 'already decided');

  v_first := (public.work_edit_request(wt.id('tracker'), v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T08:00-10:00","ended_at":"2026-03-02T11:00-10:00"}', 'Longer') ->> 'request_id')::uuid;
  perform wt.ok(public.work_hours_report(wt.id('tracker'), wt.id('tracker'), '2026-03-02', '2026-03-02') #> '{rows,0,flags}' = '["pending_request"]', 'a pending request is flagged');
  v_second := (public.work_edit_request(wt.id('tracker'), v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T08:00-10:00","ended_at":"2026-03-02T12:00-10:00"}', 'Even longer') ->> 'request_id')::uuid;
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin''), %L, true, null)', v_first), 'replaced');
  perform public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T08:00-10:00","ended_at":"2026-03-02T09:00-10:00"}', 'Checked the calendar');
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin''), %L, true, null)', v_second), 'changed since the request');
  perform public.work_edit_decide(wt.id('admin'), v_second, false, 'Out of date');
  perform wt.ok(wt.seconds('tracker') = 3600, 'a rejected request changes nothing');
  perform wt.fails(format('select public.work_edit_request(wt.id(''tracker''), %L, 1, ''{"kind":"change_idle"}'', ''x'')', v_entry), 'has changed');
  perform wt.fails(format('select public.work_edit_request(wt.id(''other''), %L, 2, ''{"kind":"change_idle"}'', ''x'')', v_entry), 'Entry not found');

  v_own := (public.work_edit_request(wt.id('admin_tracker'), null, null, wt.add('2026-03-02T08:00-10:00', '2026-03-02T10:00-10:00', 'p_admin'), 'Mine') ->> 'request_id')::uuid;
  perform wt.fails(format('select public.work_edit_decide(wt.id(''admin_tracker''), %L, true, null)', v_own), 'your own request');
  perform wt.fails(format('update public.work_edit_requests set status = ''approved'', decided_by = user_id, decided_at = now() where id = %L', v_own), 'check constraint');
  perform wt.fails('select public.work_entry_admin_edit(wt.id(''admin_tracker''), wt.id(''admin_tracker''), null, null, wt.add(''2026-03-03T08:00-10:00'', ''2026-03-03T09:00-10:00''), ''x'')', 'your own time');
  perform wt.fails('select public.work_entry_admin_edit(wt.id(''tracker''), wt.id(''admin_tracker''), null, null, wt.add(''2026-03-03T08:00-10:00'', ''2026-03-03T09:00-10:00''), ''x'')', 'Only admins');
  perform wt.fails('select public.work_entry_admin_edit(wt.id(''admin''), wt.id(''other''), null, null, wt.add(''2026-03-03T08:00-10:00'', ''2026-03-03T09:00-10:00''), ''x'')', 'Person not found');
  perform wt.fails(format('select public.work_entry_admin_edit(wt.id(''admin_b''), wt.id(''tracker''), %L, 2, ''{"kind":"change_idle"}'', ''x'')', v_entry), 'Entry not found');
  perform wt.fails(format('select public.work_entry_admin_edit(wt.id(''admin''), wt.id(''tracker''), %L, 2, ''{"kind":"change_idle"}'', null)', v_entry), 'reason');
  perform public.work_edit_decide(wt.id('admin'), v_own, true, null);

  perform wt.ok((select array_agg(action order by created_at) from public.work_audit_log where user_id = wt.id('tracker'))
    = array['edit_requested', 'edit_approved', 'edit_requested', 'edit_requested', 'admin_edited', 'edit_rejected'], 'every step is logged');
  perform wt.ok((select actor_id = wt.id('admin') and reason = 'Checked the calendar'
      and (before ->> 'ended_at')::timestamptz = '2026-03-02 10:00-10' and (after ->> 'ended_at')::timestamptz = '2026-03-02 09:00-10'
    from public.work_audit_log where action = 'admin_edited'), 'the log keeps who, why, before and after');
  perform wt.ok(not exists (select 1 from public.work_audit_log where actor_id = user_id and action in ('edit_approved', 'edit_rejected', 'admin_edited')), 'nobody decided their own time');
end $$;
rollback;
\echo ok - requests, approvals and admin edits

begin;
do $$
declare v_entry uuid; v jsonb; v_block uuid; v_segment uuid; q text := 'select public.work_entry_admin_edit(wt.id(''admin''), wt.id(''tracker''), %L, %s, %L, ''x'')';
begin
  v_entry := wt.three_part_entry();
  perform wt.ok(wt.seconds('tracker') = 3 * 3600, 'unanswered idle is left out and kept idle counts');

  perform wt.fails(format(q, null, 'null', wt.add('2026-03-02T11:00-10:00', '2026-03-02T13:00-10:00')), 'overlaps');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-02T13:00-10:00', '2026-03-02T13:00-10:00')), 'after the start');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-04T09:00-10:00')), '24 hours');
  perform wt.fails(format(q, null, 'null', wt.add('2126-03-02T08:00-10:00', '2126-03-02T09:00-10:00')), 'future');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00', '2026-03-03T09:00')), 'time zone');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00', 'p_other')), 'Project not found');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00', 'p_org_b')), 'Project not found');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00', null, '[]')), 'Describe the task');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00', null, '["ok", " "]')), 'Describe the task');
  perform wt.fails(format(q, null, 'null', wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00') - 'project_id'), 'Choose a project');
  perform wt.fails(format(q, null, 'null', '{"kind":"delete_entry"}'), 'Unknown kind');
  perform wt.fails(format(q, v_entry, 1, wt.add('2026-03-03T08:00-10:00', '2026-03-03T09:00-10:00')), 'does not match');
  perform wt.fails(format(q, v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T13:00-10:00","ended_at":"2026-03-02T14:00-10:00"}'), 'must overlap');
  perform public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), null, null, wt.add('2026-03-02T12:00-10:00', '2026-03-02T13:00-10:00'), 'Touching is allowed');
  perform wt.fails(format(q, v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T08:00-10:00","ended_at":"2026-03-02T12:30-10:00"}'), 'overlaps');

  v := public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 1, '{"kind":"change_times","started_at":"2026-03-02T09:15-10:00","ended_at":"2026-03-02T11:15-10:00"}', 'Clip');
  perform wt.ok((select array_agg(started_at order by started_at) = array['2026-03-02 09:15-10', '2026-03-02 10:00-10']::timestamptz[]
      and array_agg(ended_at order by started_at) = array['2026-03-02 10:00-10', '2026-03-02 11:15-10']::timestamptz[]
    from public.work_segments where entry_id = v_entry), 'moving times in clips the parts');
  perform wt.ok((select array_agg(started_at order by started_at) = array['2026-03-02 09:15-10', '2026-03-02 11:00-10']::timestamptz[]
      and array_agg(ended_at order by started_at) = array['2026-03-02 09:30-10', '2026-03-02 11:15-10']::timestamptz[]
    from public.work_idle_blocks where entry_id = v_entry), 'and clips idle time');

  v := public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 2, '{"kind":"change_times","started_at":"2026-03-02T07:00-10:00","ended_at":"2026-03-02T12:00-10:00"}', 'Stretch');
  perform wt.ok((select count(*) = 2 and min(started_at) = '2026-03-02 07:00-10' and max(ended_at) = '2026-03-02 12:00-10'
    from public.work_segments where entry_id = v_entry), 'moving times out stretches the first and last parts');

  v_segment := (v #>> '{segments,0,id}')::uuid;
  v_block := (v #>> '{idle_blocks,0,id}')::uuid;
  perform wt.fails(format(q, v_entry, 3, jsonb_build_object('kind', 'change_project', 'segment_id', v_segment, 'project_id', wt.id('p_other'))), 'Project not found');
  perform wt.fails(format(q, v_entry, 3, jsonb_build_object('kind', 'change_project', 'segment_id', gen_random_uuid(), 'project_id', null)), 'not found');
  v := public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 3, jsonb_build_object('kind', 'change_project', 'segment_id', v_segment, 'project_id', wt.id('p1')), 'Project');
  perform wt.ok(v #>> '{segments,0,project_name}' = 'One', 'the project can be corrected');
  perform wt.fails(format(q, v_entry, 4, jsonb_build_object('kind', 'change_idle', 'block_id', v_block, 'decision', 'maybe')), 'keep or discard');
  v := public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 4, jsonb_build_object('kind', 'change_idle', 'block_id', v_block, 'decision', 'keep'), 'Was in a meeting');
  perform wt.ok(v #>> '{idle_blocks,0,reason}' = 'Was in a meeting' and (v ->> 'version')::int = 5, 'an idle answer can be corrected');

  perform public.work_timer_start(wt.id('tracker'), null);
  perform wt.fails(format(q, (wt.running('tracker')).id, 1, '{"kind":"change_times"}'), 'Stop the timer');
end $$;
rollback;

begin;
do $$
declare v_entry uuid; v_at timestamptz;
begin
  -- Contact was lost the moment the timer started, so the entry has no length.
  perform public.work_timer_start(wt.id('tracker'), wt.id('p1'));
  perform wt.back('tracker', '2 hours');
  v_entry := (wt.running('tracker')).id;
  v_at := (wt.running('tracker')).started_at;
  perform public.work_timer_state(wt.id('tracker'));
  perform public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), v_entry, 1,
    jsonb_build_object('kind', 'change_times', 'started_at', v_at, 'ended_at', v_at + interval '1 hour'), 'Computer crashed');
  perform wt.ok((select count(*) = 1 and min(started_at) = v_at and max(ended_at) = v_at + interval '1 hour' from public.work_segments where entry_id = v_entry), 'an entry with no length can be stretched');
end $$;
rollback;

begin;
do $$
declare
  v_entry uuid;
  q constant text := 'select public.work_entry_admin_edit(wt.id(''admin''), wt.id(''tracker''), %L, 1, %L, ''x'')';
begin
  insert into public.work_entries (organization_id, user_id, source, started_at, ended_at, end_reason)
  values (wt.id('org_a'), wt.id('tracker'), 'manual', '2026-03-06 08:00-10', '2026-03-08 08:00-10', 'manual') returning id into v_entry;
  insert into public.work_segments (entry_id, started_at, ended_at) values (v_entry, '2026-03-06 08:00-10', '2026-03-08 08:00-10');
  perform wt.fails(format(q, v_entry, '{"kind":"change_times","started_at":"2026-03-06T08:00:00-10:00","ended_at":"2026-03-08T09:00:00-10:00"}'), '24 hours');
  execute format(q, v_entry, '{"kind":"change_times","started_at":"2026-03-06T08:00:00-10:00","ended_at":"2026-03-07T20:00:00-10:00"}');
  perform wt.ok((select ended_at - started_at = interval '36 hours' from public.work_entries where id = v_entry), 'a timer left on over a weekend can be shortened');
end $$;
rollback;
\echo ok - every kind of change

begin;
do $$
declare v jsonb;
begin
  perform public.work_entry_admin_edit(wt.id('admin'), wt.id('tracker'), null, null, wt.add('2026-03-02T22:00-10:00', '2026-03-03T01:30-10:00', 'p1', '["Labels", "Boxes"]'), 'Late night');
  perform public.work_entry_admin_edit(wt.id('admin'), wt.id('admin_tracker'), null, null, wt.add('2026-03-02T08:00-10:00', '2026-03-02T08:20-10:00'), 'Short');
  v := public.work_hours_report(wt.id('tracker'), wt.id('tracker'), '2026-03-01', '2026-03-31');
  perform wt.ok(v #>> '{rows,0,date}' = '2026-03-02' and (v #>> '{rows,0,seconds}')::int = 7200
    and v #>> '{rows,1,date}' = '2026-03-03' and (v #>> '{rows,1,seconds}')::int = 5400 and jsonb_array_length(v -> 'rows') = 2, 'work past midnight is split by Hawaii day');
  perform wt.ok(v #> '{rows,0,tasks}' = '["Labels", "Boxes"]' and (v #>> '{rows,1,hours}')::numeric = 1.5 and v #>> '{rows,0,source}' = 'manual', 'rows carry tasks, hours and source');
  perform wt.ok(wt.seconds('tracker', '2026-03-02', '2026-03-02') = 7200 and wt.seconds('tracker', '2026-03-03', '2026-03-03') = 5400, 'a one-day range takes only that day');

  v := public.work_hours_report(wt.id('admin'), null, '2026-03-01', '2026-03-31');
  perform wt.ok(jsonb_array_length(v -> 'rows') = 3 and (v ->> 'total_seconds')::int = 7200 + 5400 + 1200, 'admins see everyone in their organization');
  perform wt.ok((v ->> 'total_seconds')::int = (select sum((r ->> 'seconds')::int) from jsonb_array_elements(v -> 'rows') r), 'the total is the sum of the rows');
  perform wt.ok(public.work_hours_report(wt.id('admin_b'), null, '2026-03-01', '2026-03-31') -> 'rows' = '[]', 'and nobody outside it');
  perform wt.fails('select public.work_hours_report(wt.id(''tracker''), wt.id(''admin_tracker''), ''2026-03-01'', ''2026-03-31'')', 'your own hours');
  perform wt.fails('select public.work_hours_report(wt.id(''tracker''), null, ''2026-03-01'', ''2026-03-31'')', 'your own hours');
  perform wt.fails('select public.work_hours_report(wt.id(''nontracker''), wt.id(''nontracker''), ''2026-03-01'', ''2026-03-31'')', 'not turned on');
  perform wt.fails('select public.work_hours_report(wt.id(''admin''), null, ''2026-03-31'', ''2026-03-01'')', 'date range');

  with e as (
    insert into public.work_entries (organization_id, user_id, source, started_at, ended_at, end_reason)
    values (wt.id('org_b'), wt.id('admin_tracker'), 'manual', '2026-03-04 08:00-10', '2026-03-04 09:00-10', 'manual')
    returning id, started_at, ended_at
  ) insert into public.work_segments (entry_id, started_at, ended_at) select id, started_at, ended_at from e;
  perform wt.ok(wt.seconds('admin_tracker', '2026-03-01', '2026-03-31') = 1200, 'an admin''s report on themselves covers their current organization');
  perform wt.ok((public.work_hours_report(wt.id('admin_tracker'), wt.id('admin_tracker'), '2026-03-01', '2026-03-31', true) ->> 'total_seconds')::int = 4800, 'their own page covers every organization');
  perform wt.ok(jsonb_array_length(public.work_hours_report(wt.id('admin'), wt.id('admin_tracker'), '2026-03-01', '2026-03-31', true) -> 'rows') = 1, 'nobody else can ask for that');

  perform public.work_timer_start(wt.id('tracker'), null);
  v := public.work_hours_report(wt.id('admin'), null, current_date - 1, current_date + 1);
  perform wt.ok(v -> 'rows' = '[]' and v #>> '{running,0,person}' = 'tracker', 'a running timer is listed but not counted');
  perform wt.back('tracker', '3 hours');
  v := public.work_hours_report(wt.id('admin'), null, current_date - 2, current_date + 1);
  perform wt.ok(v -> 'running' = '[]' and (select end_reason = 'lost_contact' from public.work_entries where source = 'timer'), 'an admin report ends timers that lost contact');
end $$;
rollback;
\echo ok - hours report
