-- ROLLBACK of 20261217173654_rule_columns
-- Removes the D1/D4/D8 columns and statuses. Run the 20261217175847 and 20261217175606 rollbacks first.
-- It refuses to run while rows use the new statuses, because restoring the old CHECK constraints would
-- otherwise require deleting or rewriting operational records. Decide what those rows should become first.
do $$
begin
  if exists (select 1 from public.bookings where status = 'NO_SHOW') then
    raise exception 'NO_SHOW bookings exist; roll back 20261217175847 first or decide their status';
  end if;
  if exists (select 1 from public.truck_assignments where status = 'CANCELLED') then
    raise exception 'CANCELLED assignments exist; they record approved exits without loading and cannot be mapped to an old status automatically';
  end if;
end $$;

alter publication supabase_realtime drop table public.profiles;

drop index if exists public.gate_entries_booking_idx;
drop index if exists public.gate_entries_entered_by_idx;
drop index if exists public.gate_entries_exited_by_idx;
drop index if exists public.gate_entries_exception_by_idx;
drop index if exists public.truck_assignments_cancelled_by_idx;
drop index if exists public.profiles_approved_by_idx;
drop index if exists public.truck_assignments_bay_idx;

alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  CHECK ((status = ANY (ARRAY['BOOKED'::text, 'CANCELLED'::text, 'COMPLETED'::text])));

alter table public.truck_assignments drop constraint truck_assignments_lifecycle_check;
alter table public.truck_assignments drop constraint truck_assignments_status_check;
alter table public.truck_assignments add constraint truck_assignments_status_check
  CHECK ((status = ANY (ARRAY['ASSIGNED'::text, 'LOADING'::text, 'COMPLETED'::text])));
alter table public.truck_assignments add constraint truck_assignments_lifecycle_check
  CHECK ((((status = 'ASSIGNED'::text) AND (loading_started_at IS NULL) AND (loading_completed_at IS NULL)) OR ((status = 'LOADING'::text) AND (loading_started_at IS NOT NULL) AND (loading_completed_at IS NULL)) OR ((status = 'COMPLETED'::text) AND (loading_started_at IS NOT NULL) AND (loading_completed_at IS NOT NULL) AND (loading_completed_at >= loading_started_at))));
alter table public.truck_assignments drop column cancel_reason, drop column cancelled_by, drop column cancelled_at;

alter table public.gate_entries drop constraint gate_entries_exit_exception_complete;
alter table public.gate_entries drop column exit_exception_at, drop column exit_exception_by, drop column exit_exception_reason;

-- Removes company approval history (who approved whom and when). Export it first if it must be kept:
--   select id, approved_at, approved_by from public.profiles where approved_at is not null;
alter table public.profiles drop column approved_by, drop column approved_at;
