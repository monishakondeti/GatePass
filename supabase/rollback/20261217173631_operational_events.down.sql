-- ROLLBACK of 20261217173631_operational_events. Run all later rollbacks first.
-- WARNING: deletes the audit log. Export it first if it must be kept:
--   select * from public.operational_events order by id;
alter publication supabase_realtime drop table public.operational_events;
drop function if exists public._log_event(text, text, uuid, uuid, uuid, uuid, uuid, uuid, jsonb);
drop table if exists public.operational_events;
drop function if exists public.operational_events_immutable();
