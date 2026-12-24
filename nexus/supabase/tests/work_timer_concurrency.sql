-- Two real connections: "a" acts and holds its transaction open, "b" tries at
-- the same time and has to wait, then "a" commits.

create function wt.race(p_first text, p_second text) returns text language plpgsql as $$
declare
  v_deadline timestamptz := clock_timestamp() + interval '20 seconds';
  v_result text;
begin
  perform wt.dblink_connect('a', 'user=postgres dbname=' || current_database());
  perform wt.dblink_connect('b', 'user=postgres dbname=' || current_database());
  perform wt.dblink_exec('a', 'begin');
  perform * from wt.dblink('a', p_first) as r(value text);
  perform wt.dblink_send_query('b', p_second);
  while not exists (
    select 1 from pg_locks where locktype = 'advisory' and not granted
      and database = (select oid from pg_database where datname = current_database())
  ) loop
    if clock_timestamp() > v_deadline then raise exception 'FAILED: the second connection never waited'; end if;
    perform pg_sleep(0.01);
  end loop;
  perform wt.dblink_exec('a', 'commit');
  begin
    select value into v_result from wt.dblink_get_result('b') as r(value text);
  exception when others then
    v_result := sqlerrm;
  end;
  perform wt.dblink_disconnect('a');
  perform wt.dblink_disconnect('b');
  return v_result;
end $$;

do $$
declare v text;
begin
  v := wt.race('select public.work_timer_start(wt.id(''tracker''), null)::text', 'select public.work_timer_start(wt.id(''tracker''), null)::text');
  perform wt.ok(v like '%already running%', 'the second start is refused, got: ' || v);
end $$;
select wt.ok((select count(*) = 1 from public.work_entries), 'two starts at once make one entry');
\echo ok - start against start

do $$
declare v text;
begin
  v := wt.race('select public.work_timer_stop(wt.id(''tracker''), ''Stopped'')::text', 'select public.work_timer_switch(wt.id(''tracker''), wt.id(''p1''), ''Switched'')::text');
  perform wt.ok(v like '%No timer is running%', 'a switch cannot reopen a stopped timer, got: ' || v);
end $$;
select wt.ok((select count(*) = 1 and bool_and(ended_at is not null) from public.work_segments), 'stop against switch leaves one closed part');
\echo ok - stop against switch

select public.work_timer_start(wt.id('tracker'), null) \g /dev/null
do $$
declare v text;
begin
  v := wt.race('select public.work_timer_switch(wt.id(''tracker''), wt.id(''p1''), ''Switched'')::text', 'select public.work_timer_stop(wt.id(''tracker''), ''Stopped'')::text');
  perform wt.ok((v::jsonb ->> 'end_reason') = 'stopped' and jsonb_array_length(v::jsonb -> 'segments') = 2, 'a stop after a switch ends the new part');
end $$;
select wt.ok((select bool_and(ended_at is not null) from public.work_segments), 'switch against stop leaves nothing open');
\echo ok - switch against stop

select public.work_timer_start(wt.id('tracker'), null) \g /dev/null
do $$
declare v text; v_token uuid := (wt.running('tracker')).contact_token;
begin
  v := wt.race('select public.work_timer_stop(wt.id(''tracker''), ''Stopped'')::text', format('select public.work_timer_heartbeat(wt.id(''tracker''), %L, ''idle'')::text', v_token));
  perform wt.ok(v::jsonb ->> 'reason' = 'not_running', 'a late heartbeat does not revive a stopped timer');
end $$;
select wt.ok(not exists (select 1 from public.work_entries where ended_at is null) and not exists (select 1 from public.work_idle_blocks), 'heartbeat against stop leaves nothing open');
\echo ok - heartbeat against stop
