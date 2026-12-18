-- =====================================================================================================
-- GatePass 20261217173631 — append-only operational event log                   Resolves: DB10
-- -----------------------------------------------------------------------------------------------------
-- Replaces Stage B 002. Changes from Stage B after the live audit:
--   * Live default privileges grant anon/authenticated ALL on new tables, USAGE on new sequences and
--     EXECUTE on new functions in public. Every new object below therefore revokes explicitly,
--     including the identity sequence (Stage B missed the sequence).
--   * Action list covers the D1/D4/D5/D8 events added by later migrations.
-- Data impact  None (new empty table).
-- Rollback     rollback/20261217173631_operational_events.down.sql (after rolling back later files).
-- =====================================================================================================

create table public.operational_events (
  id             bigint generated always as identity primary key,
  occurred_at    timestamptz not null default now(),
  actor_id       uuid,
  actor_role     text,
  action         text not null,
  result         text,
  booking_id     uuid,
  gate_pass_id   uuid,
  gate_entry_id  uuid,
  truck_id       uuid,
  assignment_id  uuid,
  loading_bay_id uuid,
  details        jsonb not null default '{}'::jsonb,
  constraint operational_events_action_check check (action = any (array[
    'BOOKING_CREATED', 'BOOKING_CANCELLED', 'BOOKING_NO_SHOW', 'PASS_REISSUED', 'PASS_SCANNED',
    'ENTRY_RECORDED', 'BAY_ASSIGNED', 'ASSIGNMENT_CANCELLED', 'LOADING_STARTED', 'LOADING_COMPLETED',
    'EXIT_RECORDED', 'EXIT_REJECTED', 'EXIT_EXCEPTION_APPROVED', 'BAY_STATUS_CHANGED',
    'COMPANY_APPROVED', 'COMPANY_APPROVAL_REVOKED'
  ]))
);

comment on table public.operational_events is
  'Append-only audit log of GatePass operations. Written only inside SECURITY DEFINER RPCs via _log_event(). No foreign keys by design: logging must never add row locks to operational paths.';

create index operational_events_occurred_idx on public.operational_events (occurred_at desc);
create index operational_events_entry_idx    on public.operational_events (gate_entry_id) where gate_entry_id is not null;
create index operational_events_booking_idx  on public.operational_events (booking_id)    where booking_id is not null;

create or replace function public.operational_events_immutable()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  raise exception 'operational_events is append-only' using errcode = '42501';
end;
$function$;

create trigger operational_events_no_update_delete
  before update or delete on public.operational_events
  for each row execute function public.operational_events_immutable();

create trigger operational_events_no_truncate
  before truncate on public.operational_events
  for each statement execute function public.operational_events_immutable();

alter table public.operational_events enable row level security;

create policy operational_events_select_manager on public.operational_events
  as permissive for select to authenticated
  using ((select public.current_app_role()) = 'manager');

revoke all on public.operational_events from public, anon, authenticated;
grant select on public.operational_events to authenticated;          -- rows limited by the policy
grant all on public.operational_events to service_role;
revoke all on sequence public.operational_events_id_seq from public, anon, authenticated;
grant usage, select on sequence public.operational_events_id_seq to service_role;

create or replace function public._log_event(
  p_action         text,
  p_result         text  default null,
  p_booking_id     uuid  default null,
  p_gate_pass_id   uuid  default null,
  p_gate_entry_id  uuid  default null,
  p_truck_id       uuid  default null,
  p_assignment_id  uuid  default null,
  p_loading_bay_id uuid  default null,
  p_details        jsonb default '{}'::jsonb
)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  insert into public.operational_events (
    actor_id, actor_role, action, result, booking_id, gate_pass_id, gate_entry_id,
    truck_id, assignment_id, loading_bay_id, details)
  values (
    (select auth.uid()), public.current_app_role(), p_action, p_result, p_booking_id, p_gate_pass_id,
    p_gate_entry_id, p_truck_id, p_assignment_id, p_loading_bay_id, coalesce(p_details, '{}'::jsonb));
end;
$function$;

revoke execute on function public._log_event(text, text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.operational_events_immutable() from public, anon, authenticated;
grant execute on function public._log_event(text, text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb) to service_role;

alter publication supabase_realtime add table public.operational_events;

do $$
begin
  if has_function_privilege('anon', 'public._log_event(text, text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public._log_event(text, text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb)', 'EXECUTE') then
    raise exception 'verification failed: API roles can call _log_event';
  end if;
  if has_table_privilege('authenticated', 'public.operational_events', 'INSERT')
     or has_table_privilege('authenticated', 'public.operational_events', 'UPDATE')
     or has_table_privilege('authenticated', 'public.operational_events', 'DELETE')
     or has_table_privilege('anon', 'public.operational_events', 'SELECT') then
    raise exception 'verification failed: API roles can write or anon can read operational_events';
  end if;
  if has_sequence_privilege('authenticated', 'public.operational_events_id_seq', 'USAGE')
     or has_sequence_privilege('anon', 'public.operational_events_id_seq', 'USAGE') then
    raise exception 'verification failed: API roles can use the event id sequence';
  end if;
end $$;
