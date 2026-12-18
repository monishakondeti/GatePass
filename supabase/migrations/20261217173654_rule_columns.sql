-- =====================================================================================================
-- GatePass 20261217173654 — columns and statuses for decisions D1, D4, D8       Resolves: DB1, DB13, DB14, DB12
-- -----------------------------------------------------------------------------------------------------
-- Additive schema changes only. No existing value is altered except the D4 back-fill below.
--   profiles           approved_at, approved_by      (D4: managers approve transport companies)
--   gate_entries       exit_exception_reason/_by/_at (D1: manager-approved exit without loading)
--   truck_assignments  CANCELLED status, cancelled_at/_by, cancel_reason (D1: unstarted assignment released)
--   bookings           NO_SHOW status                (D8: unused bookings after expiry)
--   indexes            the 3 foreign keys the advisor reported unindexed, plus the new ones
--   realtime           profiles added, so a company sees its approval without reloading
-- Back-fill    Every EXISTING transport_company profile is marked approved now (approved_by NULL =
--              approved by this migration), so the current company keeps working. New sign-ups start
--              unapproved.
-- Constraints  The two replaced CHECK constraints only gain allowed values; existing rows satisfy them.
-- Rollback     rollback/20261217173654_rule_columns.down.sql
-- =====================================================================================================

-- D4 ------------------------------------------------------------------------------------------------
alter table public.profiles
  add column approved_at timestamptz,
  add column approved_by uuid references public.profiles(id);

comment on column public.profiles.approved_at is 'Set by a manager (approve_company) before a transport company may register trucks or book. NULL = awaiting approval.';

update public.profiles
set approved_at = now()
where role = 'transport_company' and approved_at is null;

-- D1 ------------------------------------------------------------------------------------------------
alter table public.gate_entries
  add column exit_exception_reason text,
  add column exit_exception_by uuid references public.profiles(id),
  add column exit_exception_at timestamptz,
  add constraint gate_entries_exit_exception_complete check (
    (exit_exception_at is null and exit_exception_by is null and exit_exception_reason is null)
    or (exit_exception_at is not null and exit_exception_by is not null
        and length(btrim(exit_exception_reason)) between 5 and 500)
  );

alter table public.truck_assignments
  add column cancelled_at timestamptz,
  add column cancelled_by uuid references public.profiles(id),
  add column cancel_reason text;

alter table public.truck_assignments drop constraint truck_assignments_status_check;
alter table public.truck_assignments add constraint truck_assignments_status_check
  check (status = any (array['ASSIGNED'::text, 'LOADING'::text, 'COMPLETED'::text, 'CANCELLED'::text]));

alter table public.truck_assignments drop constraint truck_assignments_lifecycle_check;
alter table public.truck_assignments add constraint truck_assignments_lifecycle_check check (
  (status = 'ASSIGNED'  and loading_started_at is null     and loading_completed_at is null and cancelled_at is null)
  or (status = 'LOADING'   and loading_started_at is not null and loading_completed_at is null and cancelled_at is null)
  or (status = 'COMPLETED' and loading_started_at is not null and loading_completed_at is not null
      and loading_completed_at >= loading_started_at and cancelled_at is null)
  or (status = 'CANCELLED' and loading_started_at is null and loading_completed_at is null
      and cancelled_at is not null and cancelled_by is not null)
);

-- D8 ------------------------------------------------------------------------------------------------
alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status = any (array['BOOKED'::text, 'CANCELLED'::text, 'COMPLETED'::text, 'NO_SHOW'::text]));

-- Indexes ---------------------------------------------------------------------------------------------
create index if not exists gate_entries_booking_idx      on public.gate_entries (booking_id);
create index if not exists gate_entries_entered_by_idx   on public.gate_entries (entered_by);
create index if not exists gate_entries_exited_by_idx    on public.gate_entries (exited_by);
create index if not exists gate_entries_exception_by_idx on public.gate_entries (exit_exception_by) where exit_exception_by is not null;
create index if not exists truck_assignments_cancelled_by_idx on public.truck_assignments (cancelled_by) where cancelled_by is not null;
create index if not exists profiles_approved_by_idx      on public.profiles (approved_by) where approved_by is not null;
create index if not exists truck_assignments_bay_idx     on public.truck_assignments (loading_bay_id);

-- Realtime ----------------------------------------------------------------------------------------------
alter publication supabase_realtime add table public.profiles;

do $$
begin
  if exists (select 1 from public.profiles where role = 'transport_company' and approved_at is null) then
    raise exception 'verification failed: an existing company was left unapproved';
  end if;
end $$;
