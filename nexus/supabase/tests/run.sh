#!/bin/bash
# Tests the work timer migration in a throwaway database inside a LOCAL Supabase
# container. Copies the structure of its "postgres" database, never the rows.
set -euo pipefail
cd "$(dirname "$0")"

container="${SUPABASE_DB_CONTAINER:-supabase_db_nexus-timer-local}"
db=work_timer_test
migration=../migrations/079_work_timer.sql

case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in
  unix://*) ;;
  *) echo "Refusing to run: Docker is not on this computer"; exit 1 ;;
esac
if [ "$(docker inspect --format '{{.State.Running}}' "$container" 2>/dev/null)" != true ]; then
  echo "Start the local Supabase first ($container is not running)"; exit 1
fi

run() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$container" "$@"; }
admin() { run psql -U supabase_admin -v ON_ERROR_STOP=1 -qAtX "$@"; }
owner() { run psql -U postgres -d "$db" -v ON_ERROR_STOP=1 -qAtX "$@"; }
drop_db() { admin -d postgres -c "drop database if exists $db with (force)"; }

# Everything about the existing public tables that a migration could change.
fingerprint() {
  owner <<'SQL'
with t as (
  select c.* from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p', 'S') and c.relname not like 'work\_%'
)
select 'table', relname, relacl::text, relrowsecurity::text, relforcerowsecurity::text from t
union all select 'column', t.relname, a.attname, format_type(a.atttypid, a.atttypmod) || a.attnotnull || coalesce(a.attacl::text, ''), coalesce(pg_get_expr(d.adbin, d.adrelid), '')
  from t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 left join pg_attrdef d on d.adrelid = t.oid and d.adnum = a.attnum
union all select 'constraint', t.relname, k.conname, pg_get_constraintdef(k.oid), '' from t join pg_constraint k on k.conrelid = t.oid
union all select 'index', t.relname, pg_get_indexdef(i.indexrelid), '', '' from t join pg_index i on i.indrelid = t.oid
union all select 'policy', t.relname, p.polname, p.polcmd::text || p.polroles::text, coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')
  from t join pg_policy p on p.polrelid = t.oid
union all select 'trigger', t.relname, pg_get_triggerdef(g.oid), g.tgenabled::text, '' from t join pg_trigger g on g.tgrelid = t.oid and not g.tgisinternal
union all select 'function', f.proname, f.oid::regprocedure::text, md5(f.prosrc), f.proacl::text
  from pg_proc f where f.pronamespace = 'public'::regnamespace and f.proname not like 'work\_%'
order by 1, 2, 3, 4, 5;
SQL
}

trap drop_db EXIT
drop_db
admin -d postgres -c "create database $db owner postgres"
admin -d "$db" -c 'create schema extensions; create extension "uuid-ossp" schema extensions; create extension pgcrypto schema extensions;'
run pg_dump -U supabase_admin -d postgres --schema-only -n auth -n public -T 'public.work_*' \
  | sed 's/^CREATE SCHEMA /CREATE SCHEMA IF NOT EXISTS /' \
  | admin -d "$db" >/dev/null
admin -d "$db" <<'SQL'
do $$
declare f regprocedure;
begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and proname like 'work\_%' loop
    execute format('drop function %s cascade', f);
  end loop;
end $$;
SQL

before="$(fingerprint)"
owner < "$migration"
owner < "$migration"
after="$(fingerprint)"
if [ -z "$before" ] || [ "$before" != "$after" ]; then
  echo "FAILED: 079 changed something that already existed"
  diff <(echo "$before") <(echo "$after") || true
  exit 1
fi
echo "ok - 079 loads twice and changes no existing table or function ($(echo "$before" | wc -l | tr -d ' ') items compared)"

admin -d "$db" < work_timer_setup.sql
owner < work_timer.sql
admin -d "$db" < work_timer_concurrency.sql
echo "All work timer SQL tests passed"
