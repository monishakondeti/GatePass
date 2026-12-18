-- ROLLBACK of 20261217175847_no_show_job
-- Unschedules the job, restores bookings and passes the sweep changed (found through the audit log),
-- and drops the sweep function. pg_cron itself is left installed (dropping it deletes every cron job).
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- dynamic SQL: cron.job does not exist (and must not be parsed) when pg_cron is absent
    if (select count(*) from pg_catalog.pg_class where relname = 'job' and relnamespace = 'cron'::regnamespace) > 0 then
      execute $q$select cron.unschedule(jobid) from cron.job where jobname = 'gatepass-expire-no-shows'$q$;
    end if;
  end if;
end $$;

update public.bookings b set status = 'BOOKED'
where b.status = 'NO_SHOW'
  and exists (select 1 from public.operational_events e where e.action = 'BOOKING_NO_SHOW' and e.booking_id = b.id);

update public.gate_passes gp set status = 'ACTIVE'
where gp.status = 'EXPIRED'
  and exists (select 1 from public.operational_events e where e.action = 'BOOKING_NO_SHOW' and e.gate_pass_id = gp.id);

drop function if exists public.expire_stale_passes_and_no_shows();
