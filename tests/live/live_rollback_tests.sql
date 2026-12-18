-- =====================================================================================================
-- GatePass live verification suite (runs against the connected Supabase project, changes nothing)
-- -----------------------------------------------------------------------------------------------------
-- Everything runs inside ONE transaction that always aborts: the final RAISE carries the results out as
-- the error message, and Postgres rolls back every row, role switch and audit event. Synthetic users,
-- trucks and a test bay are created inside that transaction only. The only lasting side effect is that
-- the operational_events id sequence advances (sequences are not transactional), leaving a gap in ids.
-- Run as postgres (Supabase SQL Editor or the MCP execute_sql tool).
-- =====================================================================================================
begin;

create function pg_temp.t_q(p_uid uuid, p_sql text) returns text language plpgsql as $f$
declare r text;
begin
  begin
    if p_uid is null then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      execute 'set local role anon';
    else
      perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
      execute 'set local role authenticated';
    end if;
    execute p_sql into r;
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    return coalesce(r, '(null)');
  exception when others then
    return 'ERR:' || sqlstate || ':' || left(sqlerrm, 90);
  end;
end $f$;

create function pg_temp.ist_slot(k int) returns timestamptz language sql as $f$
  select (date_trunc('hour', now() at time zone 'Asia/Kolkata') + make_interval(hours => k)) at time zone 'Asia/Kolkata'
$f$;

do $t$
declare
  res text[] := '{}';
  c1 uuid := gen_random_uuid(); c2 uuid := gen_random_uuid(); c3 uuid := gen_random_uuid();
  g uuid := gen_random_uuid(); o uuid := gen_random_uuid(); m uuid := gen_random_uuid();
  bay uuid; t1 uuid; t2 uuid; t3 uuid; t4 uuid; tb uuid;
  b1 uuid; p1 text; b2 uuid; p2 text; b3 uuid; p3 text; bb uuid; pb text; bx uuid; px text;
  e1 uuid; e2 uuid; a1 uuid; r text; r2 text; n int; tok text;
  procedure_ok boolean;
  tbl text; fn text;
  pass_cnt int := 0; fail_cnt int := 0; item text;
begin
  -- ---------------------------------------------------------------- synthetic users (rolled back)
  insert into auth.users (id, email) values
    (c1, 'gp-test-c1@example.invalid'), (c2, 'gp-test-c2@example.invalid'), (c3, 'gp-test-c3@example.invalid'),
    (g, 'gp-test-guard@example.invalid'), (o, 'gp-test-operator@example.invalid'), (m, 'gp-test-manager@example.invalid');
  update public.profiles set role = 'transport_company', approved_at = now() where id in (c1, c2);
  update public.profiles set role = 'transport_company' where id = c3;                 -- unapproved
  update public.profiles set role = 'security_guard' where id = g;
  update public.profiles set role = 'loading_operator' where id = o;
  update public.profiles set role = 'manager' where id = m;
  res := res || ('L0|' || case when (select role from public.profiles where id = c3) = 'transport_company'
                               and (select approved_at from public.profiles where id = c3) is null then 'PASS' else 'FAIL' end
                 || '|new sign-up gets transport_company, unapproved (handle_new_user + default)');

  -- isolate allocation: real AVAILABLE bays go to MAINTENANCE inside this transaction only
  update public.loading_bays set status = 'MAINTENANCE' where status = 'AVAILABLE';
  insert into public.loading_bays (bay_name, supported_truck_type) values ('ZZ-TEST-BAY-F', 'FLATBED') returning id into bay;

  insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values
    ('ZZTEST0001', 'FLATBED', 'Test Driver', '9876543210', c1) returning id into t1;
  insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values
    ('ZZTEST0002', 'FLATBED', 'Test Driver', '9876543210', c1) returning id into t2;
  insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values
    ('ZZTEST0003', 'TIPPER', 'Test Driver', '9876543210', c1) returning id into t3;
  insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values
    ('ZZTEST0004', 'FLATBED', 'Test Driver', '9876543210', c1) returning id into t4;
  insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values
    ('ZZTESTB001', 'TRAILER', 'Test Driver', '9876543210', c2) returning id into tb;

  -- ---------------------------------------------------------------- A1 anonymous access
  n := 0;
  foreach tbl in array array['profiles','trucks','bookings','gate_passes','loading_bays','gate_entries',
                             'truck_assignments','v_waiting_queue','v_inside_trucks','operational_events'] loop
    if pg_temp.t_q(null, format('select count(*)::text from public.%I', tbl)) like 'ERR:42501%' then n := n + 1; end if;
  end loop;
  res := res || ('A1|' || case when n = 10 then 'PASS' else 'FAIL' end || '|anon denied on ' || n || '/10 tables and views');
  n := 0;
  foreach fn in array array['create_booking_with_pass(null::uuid, null::timestamptz)', 'scan_gate_pass(''x'')',
      'record_truck_exit(gen_random_uuid())', 'cancel_booking(gen_random_uuid())', 'reissue_gate_pass(gen_random_uuid())',
      'allocate_loading_bays()', 'start_loading(gen_random_uuid())', 'complete_loading(gen_random_uuid())',
      'dashboard_stats()', 'current_app_role()', '_allocate_bays()', 'is_approved_company()',
      'approve_company(gen_random_uuid(), true)', 'authorize_exit_without_loading(gen_random_uuid(), ''reason text'')',
      'set_bay_maintenance(gen_random_uuid(), true, null)', 'expire_stale_passes_and_no_shows()', '_log_event(''BOOKING_CREATED'')'] loop
    if pg_temp.t_q(null, 'select (public.' || fn || ')::text') like 'ERR:42501%' then n := n + 1; end if;
  end loop;
  res := res || ('A2|' || case when n = 17 then 'PASS' else 'FAIL' end || '|anon denied on ' || n || '/17 RPCs');

  -- ---------------------------------------------------------------- A3 RPC role gates
  n := 0; item := '';
  for fn, tbl in select * from (values
      (c1::text, 'scan_gate_pass(''x'')'), (g::text, format('create_booking_with_pass(%L, now())', t1)),
      (o::text, 'record_truck_exit(gen_random_uuid())'), (c1::text, 'dashboard_stats()'), (g::text, 'dashboard_stats()'),
      (o::text, 'allocate_loading_bays()'), (c1::text, 'allocate_loading_bays()'), (g::text, 'start_loading(gen_random_uuid())'),
      (m::text, 'complete_loading(gen_random_uuid())'), (c1::text, '_allocate_bays()'), (o::text, '_allocate_bays()'),
      (c1::text, 'approve_company(gen_random_uuid(), true)'), (o::text, 'approve_company(gen_random_uuid(), true)'),
      (g::text, 'authorize_exit_without_loading(gen_random_uuid(), ''reason text'')'),
      (o::text, 'set_bay_maintenance(gen_random_uuid(), true, null)'), (c1::text, 'expire_stale_passes_and_no_shows()'),
      (m::text, '_log_event(''BOOKING_CREATED'')')) v(u, f) loop
    r := pg_temp.t_q(fn::uuid, 'select (public.' || tbl || ')::text');
    if r like 'ERR:42501%' then n := n + 1; else item := item || ' ' || tbl || '->' || left(r, 30); end if;
  end loop;
  res := res || ('A3|' || case when n = 17 then 'PASS' else 'FAIL' end || '|wrong-role RPC calls refused ' || n || '/17' || item);

  -- ---------------------------------------------------------------- A4 role escalation and approval
  r  := pg_temp.t_q(c1, format('with u as (update public.profiles set role = ''manager'' where id = %L returning 1) select count(*)::text from u', c1));
  r2 := pg_temp.t_q(c3, format('with u as (update public.profiles set approved_at = now() where id = %L returning 1) select count(*)::text from u', c3));
  res := res || ('A4|' || case when r like 'ERR:42501%' and r2 like 'ERR:42501%' then 'PASS' else 'FAIL' end
                 || '|company cannot change own role (' || left(r, 9) || ') or approve itself (' || left(r2, 9) || ')');
  r := pg_temp.t_q(c1, format('with u as (update public.profiles set full_name = ''Renamed Co'' where id = %L returning 1) select count(*)::text from u', c1));
  res := res || ('A5|' || case when r = '1' then 'PASS' else 'FAIL' end || '|company can still edit its own full_name (column grant): ' || r);
  r  := pg_temp.t_q(c3, format('insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values (''ZZTESTC301'',''FLATBED'',''x'',''9876543210'',%L) returning ''inserted''', c3));
  res := res || ('A6|' || case when r like 'ERR:42501%' then 'PASS' else 'FAIL' end || '|unapproved company cannot register a truck: ' || left(r, 12));
  r := pg_temp.t_q(m, format('select out_company_id::text from public.approve_company(%L, true)', c3));
  r2 := pg_temp.t_q(c3, format('insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values (''ZZTESTC301'',''FLATBED'',''x'',''9876543210'',%L) returning ''inserted''', c3));
  res := res || ('A7|' || case when r = c3::text and r2 = 'inserted' then 'PASS' else 'FAIL' end || '|after manager approval the company can register: ' || left(r2, 20));

  -- ---------------------------------------------------------------- A8 company isolation
  bb := (pg_temp.t_q(c2, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', tb, pg_temp.ist_slot(3))))::uuid;
  n := 0;
  if pg_temp.t_q(c1, format('select count(*)::text from public.trucks where id = %L', tb)) = '0' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('select count(*)::text from public.bookings where id = %L', bb)) = '0' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('select count(*)::text from public.gate_passes where booking_id = %L', bb)) = '0' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('with u as (update public.trucks set driver_name = ''x'' where id = %L returning 1) select count(*)::text from u', tb)) = '0' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('with u as (delete from public.trucks where id = %L returning 1) select count(*)::text from u', tb)) = '0' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('select public.cancel_booking(%L)::text', bb)) like 'ERR:P0001%' then n := n + 1; end if;
  if pg_temp.t_q(c1, format('insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values (''ZZTESTX001'',''FLATBED'',''x'',''9876543210'',%L) returning 1', c2)) like 'ERR:42501%' then n := n + 1; end if;
  res := res || ('A8|' || case when n = 7 then 'PASS' else 'FAIL' end || '|company A cannot read, change, delete, cancel or create company B data: ' || n || '/7');

  -- ---------------------------------------------------------------- A9 booking rules
  b1 := (pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t1, pg_temp.ist_slot(4))))::uuid;
  b2 := (pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t2, pg_temp.ist_slot(4))))::uuid;
  b3 := (pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t3, pg_temp.ist_slot(4))))::uuid;
  r  := pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t4, pg_temp.ist_slot(4)));
  r2 := pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t1, pg_temp.ist_slot(4)));
  res := res || ('A9|' || case when b1 is not null and b2 is not null and b3 is not null and r like 'ERR:P0001%full%' and r2 like 'ERR:P0001%already%' then 'PASS' else 'FAIL' end
                 || '|capacity 3 per slot and duplicate truck/slot refused: 4th=' || left(r, 30) || ' dup=' || left(r2, 40));
  update public.bookings set status = 'COMPLETED' where id = b3;     -- D6 check, rolled back
  update public.bookings set status = 'CANCELLED' where id = b2;
  r := pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t4, pg_temp.ist_slot(4)));
  res := res || ('A10|' || case when r not like 'ERR%' then 'PASS' else 'FAIL' end || '|D6: cancelled frees a place, completed still counts (2 of 3 used, booking succeeds): ' || left(r, 12));
  r := pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t2, pg_temp.ist_slot(4)));
  res := res || ('A11|' || case when r like 'ERR:P0001%full%' then 'PASS' else 'FAIL' end || '|D6: slot with 2 open + 1 completed is full: ' || left(r, 30));
  r := pg_temp.t_q(c1, format('select out_booking_id::text from public.create_booking_with_pass(%L, %L)', t1, pg_temp.ist_slot(5) + interval '30 minutes'));
  res := res || ('A12|' || case when r like 'ERR:P0001%hour%' then 'PASS' else 'FAIL' end || '|IST half-hour slot refused: ' || left(r, 40));

  -- ---------------------------------------------------------------- A13 QR gate entry
  update public.bookings set status = 'CANCELLED' where truck_id in (t1, t2, t3, t4) and status = 'BOOKED';
  update public.gate_passes set status = 'CANCELLED' where booking_id in (select id from public.bookings where truck_id in (t1, t2, t3, t4)) and status = 'ACTIVE';
  perform set_config('request.jwt.claims', json_build_object('sub', c1, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select out_booking_id, out_token into b1, p1 from public.create_booking_with_pass(t1, pg_temp.ist_slot(6));
  select out_booking_id, out_token into b2, p2 from public.create_booking_with_pass(t2, pg_temp.ist_slot(7));
  select out_booking_id, out_token into bx, px from public.create_booking_with_pass(t4, pg_temp.ist_slot(8));
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  r := pg_temp.t_q(g, format('select out_result || '':'' || out_message from public.scan_gate_pass(%L)', p1));
  r2 := (select status from public.gate_passes where booking_id = b1);
  res := res || ('A13|' || case when r like 'TOO_EARLY%' and r2 = 'ACTIVE' then 'PASS' else 'FAIL' end || '|D2: early arrival refused, pass stays ACTIVE: ' || left(r, 70));
  -- the truck "arrives on time": move both synthetic bookings into the arrival window
  update public.bookings set booked_slot = pg_temp.ist_slot(0) where id = b1;
  update public.bookings set booked_slot = pg_temp.ist_slot(1) where id = b2;
  update public.gate_passes set expires_at = pg_temp.ist_slot(4) where booking_id = b1;
  update public.gate_passes set expires_at = pg_temp.ist_slot(5) where booking_id = b2;
  r := pg_temp.t_q(g, format('select out_result from public.scan_gate_pass(%L)', p1));
  r2 := pg_temp.t_q(g, format('select out_result from public.scan_gate_pass(%L)', p1));
  e1 := (select id from public.gate_entries where booking_id = b1);
  res := res || ('A14|' || case when r = 'ENTERED' and r2 = 'USED' and (select count(*) from public.gate_entries where booking_id = b1) = 1 then 'PASS' else 'FAIL' end
                 || '|valid pass enters once; replay refused: ' || r || ' then ' || r2);
  r := pg_temp.t_q(g, 'select out_result from public.scan_gate_pass(''not-a-real-token'')');
  res := res || ('A15|' || case when r = 'INVALID' then 'PASS' else 'FAIL' end || '|unknown token refused: ' || r);
  tok := pg_temp.t_q(c1, format('select out_token from public.reissue_gate_pass(%L)', b2));
  r := pg_temp.t_q(g, format('select out_result from public.scan_gate_pass(%L)', p2));
  r2 := pg_temp.t_q(g, format('select out_result from public.scan_gate_pass(%L)', tok));
  e2 := (select id from public.gate_entries where booking_id = b2);
  res := res || ('A16|' || case when r = 'INVALID' and r2 = 'ENTERED' then 'PASS' else 'FAIL' end || '|reissue invalidates the old QR; new QR enters: ' || r || '/' || r2);
  r := pg_temp.t_q(c1, format('select public.cancel_booking(%L)::text', bx));
  r2 := pg_temp.t_q(g, format('select out_result from public.scan_gate_pass(%L)', px));
  res := res || ('A17|' || case when r2 = 'CANCELLED' then 'PASS' else 'FAIL' end || '|cancelled pass refused: ' || r2);

  -- ---------------------------------------------------------------- A18 allocation, loading, exit
  a1 := (select id from public.truck_assignments where gate_entry_id = e1);
  r := (select ta.status || '@' || lb.bay_name from public.truck_assignments ta join public.loading_bays lb on lb.id = ta.loading_bay_id where ta.id = a1);
  r2 := pg_temp.t_q(o, format('select string_agg(registration_number || ''#'' || queue_position, '','') from public.v_waiting_queue where truck_id in (%L, %L)', t1, t2));
  res := res || ('A18|' || case when r = 'ASSIGNED@ZZ-TEST-BAY-F' and r2 = 'ZZTEST0002#1' then 'PASS' else 'FAIL' end
                 || '|first truck auto-assigned to the compatible bay; second waits first in queue: ' || coalesce(r, '-') || ' / ' || coalesce(r2, '-'));
  r := pg_temp.t_q(g, format('select out_result from public.record_truck_exit(%L)', e1));
  res := res || ('A19|' || case when r = 'LOADING_NOT_COMPLETE' then 'PASS' else 'FAIL' end || '|exit refused while assigned: ' || r);
  r  := pg_temp.t_q(o, format('select public.complete_loading(%L)::text', a1));
  r2 := pg_temp.t_q(o, format('select (public.start_loading(%L)).status', a1));
  res := res || ('A20|' || case when r like 'ERR:P0001%' and r2 = 'LOADING' then 'PASS' else 'FAIL' end || '|cannot complete before start; start works: ' || left(r, 40) || ' / ' || r2);
  r := pg_temp.t_q(m, format('select out_gate_entry_id::text from public.authorize_exit_without_loading(%L, ''Driver emergency call'')', e1));
  res := res || ('A21|' || case when r like 'ERR:P0001%progress%' then 'PASS' else 'FAIL' end || '|D1: a loading truck cannot be approved to leave: ' || left(r, 60));
  r := pg_temp.t_q(o, format('select (public.complete_loading(%L)).status', a1));
  r2 := (select status from public.truck_assignments where gate_entry_id = e2);
  res := res || ('A22|' || case when r = 'COMPLETED' and r2 = 'ASSIGNED' then 'PASS' else 'FAIL' end || '|completing frees the bay and the next truck is assigned: ' || r || ' / next=' || coalesce(r2, 'none'));
  r := pg_temp.t_q(g, format('select stage || '':'' || can_exit from public.v_inside_trucks where gate_entry_id = %L', e1));
  r2 := pg_temp.t_q(g, format('select out_result from public.record_truck_exit(%L)', e1));
  res := res || ('A23|' || case when r = 'READY_TO_EXIT:true' and r2 = 'EXITED' then 'PASS' else 'FAIL' end || '|ready-to-exit list matches the exit rule; exit recorded: ' || r || ' / ' || r2);
  r := pg_temp.t_q(g, format('select out_result from public.record_truck_exit(%L)', e1));
  res := res || ('A24|' || case when r = 'ALREADY_EXITED' then 'PASS' else 'FAIL' end || '|second exit refused: ' || r);
  -- D1 exception on the second (ASSIGNED) truck
  r := pg_temp.t_q(m, format('select coalesce(out_cancelled_assignment_id::text, ''none'') from public.authorize_exit_without_loading(%L, ''Load order cancelled'')', e2));
  r2 := pg_temp.t_q(g, format('select out_result || '':'' || out_message from public.record_truck_exit(%L)', e2));
  res := res || ('A25|' || case when r <> 'none' and r not like 'ERR%' and r2 like 'EXITED:%without loading%' and (select status from public.loading_bays where id = bay) = 'AVAILABLE' then 'PASS' else 'FAIL' end
                 || '|D1: manager approval cancels the unstarted assignment, frees the bay, guard records exit: ' || left(r2, 60));

  -- ---------------------------------------------------------------- A26 truck identity (D7) and maintenance (D5)
  update public.bookings set status = 'CANCELLED' where truck_id = t3 and status = 'BOOKED';
  perform set_config('request.jwt.claims', json_build_object('sub', c1, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select out_booking_id into b3 from public.create_booking_with_pass(t3, pg_temp.ist_slot(9));
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  r  := pg_temp.t_q(c1, format('with u as (update public.trucks set truck_type = ''FLATBED'' where id = %L returning 1) select count(*)::text from u', t3));
  r2 := pg_temp.t_q(c1, format('with u as (update public.trucks set driver_name = ''New Driver'' where id = %L returning 1) select count(*)::text from u', t3));
  res := res || ('A26|' || case when r like 'ERR:P0001%' and r2 = '1' then 'PASS' else 'FAIL' end || '|D7: type locked while booked; driver name editable: ' || left(r, 30) || ' / ' || r2);
  r := pg_temp.t_q(m, format('select out_status from public.set_bay_maintenance(%L, true, ''conveyor service'')', bay));
  r2 := pg_temp.t_q(m, format('select out_status from public.set_bay_maintenance(%L, false, null)', bay));
  res := res || ('A27|' || case when r = 'MAINTENANCE' and r2 = 'AVAILABLE' then 'PASS' else 'FAIL' end || '|D5: manager moves an idle bay into and out of maintenance: ' || r || ' / ' || r2);

  -- ---------------------------------------------------------------- A28 manager views and audit
  r := pg_temp.t_q(m, 'select (trucks_inside >= 0 and bays_available >= 0)::text from public.dashboard_stats()');
  res := res || ('A28|' || case when r = 'true' then 'PASS' else 'FAIL' end || '|dashboard_stats returns live counts for a manager: ' || r);
  r  := pg_temp.t_q(c1, 'select count(*)::text from public.operational_events');
  r2 := pg_temp.t_q(m, format('select count(*)::text from public.operational_events where actor_id in (%L, %L, %L, %L)', c1, g, o, m));
  res := res || ('A29|' || case when r = '0' and r2::int >= 15 then 'PASS' else 'FAIL' end || '|audit log: company sees ' || r || ' rows, manager sees ' || r2 || ' test events');
  r := pg_temp.t_q(m, 'with u as (update public.operational_events set result = ''x'' returning 1) select count(*)::text from u');
  res := res || ('A30|' || case when r like 'ERR:42501%' then 'PASS' else 'FAIL' end || '|audit log cannot be altered by a manager: ' || left(r, 12));
  r := (select string_agg(tablename, ',' order by tablename) from pg_publication_tables where pubname = 'supabase_realtime');
  res := res || ('A31|' || case when r = 'bookings,gate_entries,gate_passes,loading_bays,operational_events,profiles,truck_assignments,trucks' then 'PASS' else 'FAIL' end
                 || '|Realtime publication covers every table the dashboards subscribe to: ' || r);
  r  := pg_temp.t_q(o, 'select count(*)::text from public.v_inside_trucks');
  r2 := pg_temp.t_q(c2, format('select count(*)::text from public.v_inside_trucks where truck_id <> %L', tb));
  n := (select count(*) from public.gate_entries where status = 'INSIDE');
  res := res || ('A32|' || case when r::int = n and r2 = '0' then 'PASS' else 'FAIL' end || '|v_inside_trucks: operator sees all ' || n || ' trucks inside (' || r || '), company B sees none of the others (' || r2 || ')');

  foreach item in array res loop
    if split_part(item, '|', 2) = 'PASS' then pass_cnt := pass_cnt + 1; else fail_cnt := fail_cnt + 1; end if;
  end loop;
  raise exception 'GATEPASS_LIVE_RESULTS pass=% fail=% :: %', pass_cnt, fail_cnt, array_to_string(res, ' ;; ');
end
$t$;

commit;
