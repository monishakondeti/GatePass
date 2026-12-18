-- =====================================================================================================
-- GatePass 20261217175847 — hourly no-show sweep (D8)                                  Resolves: DB12, APP2
-- -----------------------------------------------------------------------------------------------------
-- Change       expire_stale_passes_and_no_shows(): every BOOKED booking whose ACTIVE pass has expired
--              and that never entered becomes NO_SHOW, and its pass EXPIRED. One audit row each.
--              Scheduled hourly at minute 7 with pg_cron (installed here if it is not installed).
-- Lock order   booking, then pass (same as cancel_booking, reissue_gate_pass, scan_gate_pass);
--              rows locked by a concurrent scan or cancel are skipped and handled on the next run.
-- Data impact  The first run (at the end of this file) changes the bookings that are already stale.
--              Live audit 2026-12-17: 7 bookings, BOOKED -> NO_SHOW, and their 7 passes ACTIVE -> EXPIRED.
--              Each change is logged in operational_events (action BOOKING_NO_SHOW), and the previous
--              values are in gatepass_backup_20261217, so the change is reversible.
-- Rollback     rollback/20261217175847_no_show_job.down.sql (unschedules the job, restores statuses)
-- =====================================================================================================

create or replace function public.expire_stale_passes_and_no_shows()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_count integer := 0;
  r record;
  v_pass_id uuid;
begin
  for r in
    select b.id as booking_id, b.truck_id
    from public.bookings b
    where b.status = 'BOOKED'
      and exists (select 1 from public.gate_passes gp
                  where gp.booking_id = b.id and gp.status = 'ACTIVE' and gp.expires_at <= now())
      and not exists (select 1 from public.gate_entries ge where ge.booking_id = b.id)
    order by b.id
    for update of b skip locked
  loop
    select gp.id into v_pass_id
    from public.gate_passes gp
    where gp.booking_id = r.booking_id and gp.status = 'ACTIVE' and gp.expires_at <= now()
    for update skip locked;

    continue when v_pass_id is null;

    update public.gate_passes set status = 'EXPIRED' where id = v_pass_id;
    update public.bookings set status = 'NO_SHOW' where id = r.booking_id;
    perform public._log_event('BOOKING_NO_SHOW', 'NO_SHOW', r.booking_id, v_pass_id, null, r.truck_id,
                              null, null, jsonb_build_object('by', 'expire_stale_passes_and_no_shows'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke execute on function public.expire_stale_passes_and_no_shows() from public, anon, authenticated;
grant execute on function public.expire_stale_passes_and_no_shows() to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    if not exists (select 1 from pg_extension where extname = 'pg_cron') then
      execute 'create extension pg_cron with schema pg_catalog';
    end if;
    execute 'grant usage on schema cron to postgres';
    if exists (select 1 from cron.job where jobname = 'gatepass-expire-no-shows') then
      perform cron.unschedule('gatepass-expire-no-shows');
    end if;
    perform cron.schedule('gatepass-expire-no-shows', '7 * * * *',
                          'select public.expire_stale_passes_and_no_shows()');
  else
    raise notice 'pg_cron is not available here; the no-show sweep is not scheduled';
  end if;
end $$;

select public.expire_stale_passes_and_no_shows();
