-- =====================================================================================================
-- GatePass 20261217175606 — workflow RPCs: concurrency fixes, business rules D1-D7, audit
-- -----------------------------------------------------------------------------------------------------
-- Resolves     DB2 (scan lock order), DB9b (exit/allocation race), DB1 + DB13 (D1 exit rule and
--              exception), DB3b (D2 arrival window), DB14 (D4 approval), DB7b (D6 capacity),
--              DB15 (D7 truck identity lock), D5 (bay maintenance; manager-only re-run),
--              DB10 (every action logged), L2/C3 (dashboard_stats used by the app).
-- Existing RPCs keep their names and arguments. Return shapes are unchanged except:
--   * scan_gate_pass may return the new result TOO_EARLY;
--   * record_truck_exit may return the new result EXIT_NOT_APPROVED;
--   * dashboard_stats is dropped and recreated with more columns (the current app does not call it).
-- New RPCs     approve_company, authorize_exit_without_loading, set_bay_maintenance (manager only)
-- New helpers  is_approved_company, protect_active_truck_identity (trigger)
-- New view     v_inside_trucks (security_invoker); v_waiting_queue excludes approved exits
-- Policy       trucks_insert_own additionally requires an approved company
-- Grants       Every new function: EXECUTE revoked from PUBLIC and anon (the live default ACL grants it);
--              granted to authenticated only where users call it.
-- Data impact  None.
-- Rollback     rollback/20261217175606_workflow_rpcs.down.sql (restores the 2026-12-17 definitions)
-- =====================================================================================================

-- ---------------------------------------------------------------------------------------- helpers
create or replace function public.is_approved_company()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'transport_company' and p.approved_at is not null)
$function$;

revoke execute on function public.is_approved_company() from public, anon;
grant execute on function public.is_approved_company() to authenticated, service_role;

alter policy trucks_insert_own on public.trucks
  with check ((transport_company_id = (select auth.uid()))
              and ((select public.current_app_role()) = 'transport_company')
              and (select public.is_approved_company()));

-- ---------------------------------------------------------------------------- D7 truck identity lock
create or replace function public.protect_active_truck_identity()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if (select auth.uid()) is null then
    return new;                               -- administrators (SQL editor, migrations) may correct data
  end if;
  if (new.registration_number is distinct from old.registration_number
      or new.truck_type is distinct from old.truck_type)
     and (exists (select 1 from public.bookings b where b.truck_id = old.id and b.status = 'BOOKED')
          or exists (select 1 from public.gate_entries ge where ge.truck_id = old.id and ge.status = 'INSIDE')) then
    raise exception 'Registration number and truck type cannot be changed while the truck has an open booking or is inside the plant';
  end if;
  return new;
end;
$function$;

revoke execute on function public.protect_active_truck_identity() from public, anon, authenticated;

create trigger trucks_protect_active_identity
  before update of registration_number, truck_type on public.trucks
  for each row execute function public.protect_active_truck_identity();

-- ------------------------------------------------------------------------------- booking (D4, D6)
CREATE OR REPLACE FUNCTION public.create_booking_with_pass(p_truck_id uuid, p_slot timestamp with time zone)
 RETURNS TABLE(out_booking_id uuid, out_gate_pass_id uuid, out_token text, out_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_capacity CONSTANT integer := 3;
  v_uid uuid := (SELECT auth.uid());
  v_local timestamp;
  v_truck_id uuid;
  v_booking uuid;
  v_pass uuid;
  v_token text;
  v_expires timestamptz;
BEGIN
  IF v_uid IS NULL
     OR public.current_app_role() IS DISTINCT FROM 'transport_company' THEN
    RAISE EXCEPTION 'Only transport company users can create bookings'
      USING errcode = '42501';
  END IF;

  IF NOT public.is_approved_company() THEN
    RAISE EXCEPTION 'Your company account is awaiting manager approval'
      USING errcode = '42501';
  END IF;

  IF p_truck_id IS NULL OR p_slot IS NULL THEN
    RAISE EXCEPTION 'Truck ID and booking slot are required';
  END IF;

  SELECT t.id INTO v_truck_id
  FROM public.trucks t
  WHERE t.id = p_truck_id
    AND t.transport_company_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Truck not found for this company'
      USING errcode = '42501';
  END IF;

  v_local := p_slot AT TIME ZONE 'Asia/Kolkata';

  IF v_local <> date_trunc('hour', v_local) THEN
    RAISE EXCEPTION 'Slot must start exactly on the hour (IST)';
  END IF;

  IF p_slot <= now() THEN
    RAISE EXCEPTION 'Slot must be in the future';
  END IF;

  IF p_slot > now() + interval '14 days' THEN
    RAISE EXCEPTION 'Slots can be booked at most 14 days ahead';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext('slot:' || extract(epoch FROM p_slot)::text)
  );

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE b.truck_id = v_truck_id
      AND b.booked_slot = p_slot
      AND b.status = 'BOOKED'
  ) THEN
    RAISE EXCEPTION 'This truck already has a booking for this slot';
  END IF;

  -- D6: every booking that is not cancelled occupies its slot place
  IF (
    SELECT count(*)
    FROM public.bookings b
    WHERE b.booked_slot = p_slot
      AND b.status <> 'CANCELLED'
  ) >= c_capacity THEN
    RAISE EXCEPTION 'This slot is full';
  END IF;

  INSERT INTO public.bookings (truck_id, booked_slot)
  VALUES (v_truck_id, p_slot)
  RETURNING id INTO v_booking;

  v_token := replace(
    gen_random_uuid()::text || gen_random_uuid()::text,
    '-',
    ''
  );

  v_expires := p_slot + interval '4 hours';

  INSERT INTO public.gate_passes (
    booking_id,
    token_hash,
    expires_at
  )
  VALUES (
    v_booking,
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
    v_expires
  )
  RETURNING id INTO v_pass;

  PERFORM public._log_event('BOOKING_CREATED', 'BOOKED', v_booking, v_pass, NULL, v_truck_id, NULL, NULL,
                            jsonb_build_object('booked_slot', p_slot));

  RETURN QUERY
  SELECT v_booking, v_pass, v_token, v_expires;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_b public.bookings%rowtype;
BEGIN
  IF v_uid IS NULL
     OR public.current_app_role() IS DISTINCT FROM 'transport_company' THEN
    RAISE EXCEPTION 'Only transport company users can do this'
      USING errcode = '42501';
  END IF;

  SELECT b.* INTO v_b
  FROM public.bookings b
  JOIN public.trucks t ON t.id = b.truck_id
  WHERE b.id = p_booking_id
    AND t.transport_company_id = v_uid
  FOR UPDATE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF v_b.status IS DISTINCT FROM 'BOOKED' THEN
    RAISE EXCEPTION 'Only BOOKED bookings can be cancelled';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.gate_entries ge
    WHERE ge.booking_id = v_b.id
  ) THEN
    RAISE EXCEPTION 'The truck has already entered; booking cannot be cancelled';
  END IF;

  UPDATE public.gate_passes
  SET status = 'CANCELLED'
  WHERE booking_id = v_b.id
    AND status = 'ACTIVE';

  UPDATE public.bookings
  SET status = 'CANCELLED'
  WHERE id = v_b.id;

  PERFORM public._log_event('BOOKING_CANCELLED', 'CANCELLED', v_b.id, NULL, NULL, v_b.truck_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.reissue_gate_pass(p_booking_id uuid)
 RETURNS TABLE(out_gate_pass_id uuid, out_token text, out_expires_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_gp public.gate_passes%rowtype;
  v_booking_id uuid;
  v_token text;
BEGIN
  IF v_uid IS NULL
     OR public.current_app_role() IS DISTINCT FROM 'transport_company' THEN
    RAISE EXCEPTION 'Only transport company users can do this'
      USING errcode = '42501';
  END IF;

  SELECT b.id INTO v_booking_id
  FROM public.bookings b
  JOIN public.trucks t ON t.id = b.truck_id
  WHERE b.id = p_booking_id
    AND t.transport_company_id = v_uid
    AND b.status = 'BOOKED'
  FOR UPDATE OF b;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active booking not found';
  END IF;

  SELECT gp.* INTO v_gp
  FROM public.gate_passes gp
  WHERE gp.booking_id = v_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate pass not found';
  END IF;

  IF v_gp.status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'Gate pass is %', v_gp.status;
  END IF;

  IF v_gp.expires_at <= now() THEN
    RAISE EXCEPTION 'Gate pass has expired';
  END IF;

  v_token := replace(
    gen_random_uuid()::text || gen_random_uuid()::text,
    '-',
    ''
  );

  UPDATE public.gate_passes
  SET token_hash = encode(
    sha256(convert_to(v_token, 'UTF8')),
    'hex'
  )
  WHERE id = v_gp.id;

  PERFORM public._log_event('PASS_REISSUED', 'ACTIVE', v_booking_id, v_gp.id);

  RETURN QUERY
  SELECT v_gp.id, v_token, v_gp.expires_at;
END;
$function$;

-- --------------------------------------------------------------------- gate entry (DB2 + D2 + audit)
CREATE OR REPLACE FUNCTION public.scan_gate_pass(p_token text)
 RETURNS TABLE(out_result text, out_message text, out_gate_entry_id uuid, out_truck_id uuid, out_registration_number text, out_truck_type text, out_entry_time timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  c_early CONSTANT interval := interval '60 minutes';   -- D2: entry opens 60 minutes before the slot
  v_uid        uuid := (SELECT auth.uid());
  v_hash       text;
  v_pass_id    uuid;
  v_booking_id uuid;
  v_gp         public.gate_passes%rowtype;
  v_bk         public.bookings%rowtype;
  v_tr         public.trucks%rowtype;
  v_entry      public.gate_entries%rowtype;
BEGIN
  IF v_uid IS NULL OR public.current_app_role() IS DISTINCT FROM 'security_guard' THEN
    RAISE EXCEPTION 'Only security guards can scan gate passes'
      USING errcode = '42501';
  END IF;

  IF p_token IS NULL OR length(btrim(p_token)) = 0 THEN
    out_result := 'INVALID';
    out_message := 'Empty QR code';
    PERFORM public._log_event('PASS_SCANNED', out_result);
    RETURN NEXT;
    RETURN;
  END IF;

  v_hash := encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex');

  -- 1. Locate the pass without locking it, only to learn which booking to lock first.
  SELECT gp.id, gp.booking_id INTO v_pass_id, v_booking_id
  FROM public.gate_passes gp
  WHERE gp.token_hash = v_hash;

  IF NOT FOUND THEN
    out_result := 'INVALID';
    out_message := 'Gate pass not recognised';
    PERFORM public._log_event('PASS_SCANNED', out_result);
    RETURN NEXT;
    RETURN;
  END IF;

  -- 2. Booking first: the same order as cancel_booking and reissue_gate_pass.
  SELECT * INTO v_bk
  FROM public.bookings
  WHERE id = v_booking_id
  FOR UPDATE;

  -- 3. Then the pass. Re-check the hash: a reissue committed after step 1 replaces it.
  SELECT * INTO v_gp
  FROM public.gate_passes
  WHERE id = v_pass_id
    AND token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    out_result := 'INVALID';
    out_message := 'Gate pass not recognised';
    PERFORM public._log_event('PASS_SCANNED', out_result, v_booking_id, v_pass_id, NULL, NULL, NULL, NULL,
                              jsonb_build_object('reason', 'token replaced during scan'));
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_gp.status = 'USED' THEN
    out_result := 'USED';
    out_message := 'This gate pass has already been used';
  ELSIF v_gp.status = 'CANCELLED' THEN
    out_result := 'CANCELLED';
    out_message := 'This gate pass was cancelled';
  ELSIF v_gp.status = 'EXPIRED' THEN
    out_result := 'EXPIRED';
    out_message := 'This gate pass has expired';
  END IF;

  IF out_result IS NOT NULL THEN
    PERFORM public._log_event('PASS_SCANNED', out_result, v_gp.booking_id, v_gp.id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_gp.expires_at IS NULL OR v_gp.expires_at <= now() THEN
    UPDATE public.gate_passes
    SET status = 'EXPIRED'
    WHERE id = v_gp.id;

    out_result := 'EXPIRED';
    out_message := 'This gate pass has expired';
    PERFORM public._log_event('PASS_SCANNED', out_result, v_gp.booking_id, v_gp.id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_bk.id IS NULL THEN
    out_result := 'BOOKING_INVALID';
    out_message := 'Booking not found';
    PERFORM public._log_event('PASS_SCANNED', out_result, v_gp.booking_id, v_gp.id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_bk.status IS DISTINCT FROM 'BOOKED' THEN
    out_result := 'BOOKING_INVALID';
    out_message := 'Booking is ' || COALESCE(v_bk.status, 'UNKNOWN');
    PERFORM public._log_event('PASS_SCANNED', out_result, v_bk.id, v_gp.id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF now() < v_bk.booked_slot - c_early THEN
    out_result := 'TOO_EARLY';
    out_message := 'Too early: entry opens at '
      || to_char((v_bk.booked_slot - c_early) AT TIME ZONE 'Asia/Kolkata', 'DD Mon YYYY HH24:MI') || ' IST';
    PERFORM public._log_event('PASS_SCANNED', out_result, v_bk.id, v_gp.id, NULL, v_bk.truck_id);
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO v_tr
  FROM public.trucks
  WHERE id = v_bk.truck_id
  FOR UPDATE;

  IF NOT FOUND THEN
    out_result := 'TRUCK_INVALID';
    out_message := 'Truck not found';
    PERFORM public._log_event('PASS_SCANNED', out_result, v_bk.id, v_gp.id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.gate_entries ge
    WHERE ge.truck_id = v_tr.id
      AND ge.status = 'INSIDE'
  ) THEN
    out_result := 'ALREADY_INSIDE';
    out_message := 'This truck already has an active entry';
    out_truck_id := v_tr.id;
    out_registration_number := v_tr.registration_number;
    out_truck_type := v_tr.truck_type;
    PERFORM public._log_event('PASS_SCANNED', out_result, v_bk.id, v_gp.id, NULL, v_tr.id);
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.gate_passes
  SET status = 'USED', used_at = now()
  WHERE id = v_gp.id;

  INSERT INTO public.gate_entries (
    truck_id, booking_id, gate_pass_id, entered_by
  )
  VALUES (v_tr.id, v_bk.id, v_gp.id, v_uid)
  RETURNING * INTO v_entry;

  PERFORM public._log_event('ENTRY_RECORDED', 'ENTERED', v_bk.id, v_gp.id, v_entry.id, v_tr.id);

  PERFORM public._allocate_bays();

  out_result := 'ENTERED';
  out_message := 'Entry recorded';
  out_gate_entry_id := v_entry.id;
  out_truck_id := v_tr.id;
  out_registration_number := v_tr.registration_number;
  out_truck_type := v_tr.truck_type;
  out_entry_time := v_entry.entry_time;

  RETURN NEXT;
END;
$function$;

-- --------------------------------------------------------------------------- allocation (DB9b, D1, D5)
CREATE OR REPLACE FUNCTION public._allocate_bays()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count  integer := 0;
  v_bay_id uuid;
  v_assignment_id uuid;
  w        record;
begin
  -- one allocator at a time; prevents two requests from grabbing the same bay
  perform pg_advisory_xact_lock(hashtext('allocate_bays'));

  for w in
    select ge.id as entry_id, ge.truck_id, t.truck_type, ge.booking_id
    from public.gate_entries ge
    join public.trucks t on t.id = ge.truck_id
    where ge.status = 'INSIDE'
      and ge.exit_exception_at is null                 -- D1: approved to leave without loading
      and not exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id)
    order by ge.entry_time, ge.id                      -- FIFO
    for update of ge skip locked                       -- an entry being exited right now is skipped
  loop
    -- first compatible AVAILABLE bay; a bay dedicated to this type is preferred over an "any type" bay
    select lb.id into v_bay_id
    from public.loading_bays lb
    where lb.status = 'AVAILABLE'
      and (lb.supported_truck_type is null or lb.supported_truck_type = w.truck_type)
    order by (lb.supported_truck_type is null), lb.bay_name
    limit 1
    for update;

    if v_bay_id is null then
      continue;                                        -- no compatible bay: next truck in line may still fit
    end if;

    insert into public.truck_assignments (truck_id, loading_bay_id, gate_entry_id)
    values (w.truck_id, v_bay_id, w.entry_id)
    returning id into v_assignment_id;

    update public.loading_bays set status = 'OCCUPIED' where id = v_bay_id;

    perform public._log_event('BAY_ASSIGNED', 'ASSIGNED', w.booking_id, null, w.entry_id, w.truck_id,
                              v_assignment_id, v_bay_id);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

CREATE OR REPLACE FUNCTION public.allocate_loading_bays()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- D5: allocation runs automatically after every entry, completed loading, approved exit and bay
  -- reactivation. A manual re-run is a manager tool only.
  IF (SELECT auth.uid()) IS NULL OR public.current_app_role() IS DISTINCT FROM 'manager' THEN
    RAISE EXCEPTION 'Only managers can re-run bay allocation'
      USING ERRCODE = '42501';
  END IF;

  RETURN public._allocate_bays();
END;
$function$;

CREATE OR REPLACE FUNCTION public.start_loading(p_assignment_id uuid)
 RETURNS truck_assignments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_a public.truck_assignments%rowtype;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR public.current_app_role() IS DISTINCT FROM 'loading_operator' THEN
    RAISE EXCEPTION 'Only loading operators can start loading'
      USING errcode = '42501';
  END IF;

  SELECT * INTO v_a
  FROM public.truck_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found';
  END IF;

  IF v_a.status IS DISTINCT FROM 'ASSIGNED' THEN
    RAISE EXCEPTION 'Assignment is %, expected ASSIGNED', v_a.status;
  END IF;

  UPDATE public.truck_assignments
  SET status = 'LOADING',
      loading_started_at = now()
  WHERE id = v_a.id
  RETURNING * INTO v_a;

  PERFORM public._log_event('LOADING_STARTED', 'LOADING', NULL, NULL, v_a.gate_entry_id, v_a.truck_id,
                            v_a.id, v_a.loading_bay_id);

  RETURN v_a;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_loading(p_assignment_id uuid)
 RETURNS truck_assignments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_a public.truck_assignments%rowtype;
BEGIN
  IF (SELECT auth.uid()) IS NULL
     OR public.current_app_role() IS DISTINCT FROM 'loading_operator' THEN
    RAISE EXCEPTION 'Only loading operators can complete loading'
      USING errcode = '42501';
  END IF;

  SELECT * INTO v_a
  FROM public.truck_assignments
  WHERE id = p_assignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found';
  END IF;

  IF v_a.status IS DISTINCT FROM 'LOADING' THEN
    RAISE EXCEPTION 'Assignment is %, expected LOADING', v_a.status;
  END IF;

  UPDATE public.truck_assignments
  SET status = 'COMPLETED',
      loading_completed_at = now()
  WHERE id = v_a.id
  RETURNING * INTO v_a;

  UPDATE public.loading_bays
  SET status = 'AVAILABLE'
  WHERE id = v_a.loading_bay_id
    AND status = 'OCCUPIED';

  PERFORM public._log_event('LOADING_COMPLETED', 'COMPLETED', NULL, NULL, v_a.gate_entry_id, v_a.truck_id,
                            v_a.id, v_a.loading_bay_id);

  PERFORM public._allocate_bays();

  RETURN v_a;
END;
$function$;

-- ------------------------------------------------------------------------------------ exit (D1)
CREATE OR REPLACE FUNCTION public.record_truck_exit(p_gate_entry_id uuid)
 RETURNS TABLE(out_result text, out_message text, out_exit_time timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_ge public.gate_entries%rowtype;
  v_ta_status text;
  v_without_loading boolean;
BEGIN
  IF v_uid IS NULL OR public.current_app_role() IS DISTINCT FROM 'security_guard' THEN
    RAISE EXCEPTION 'Only security guards can record exits'
      USING errcode = '42501';
  END IF;

  SELECT * INTO v_ge
  FROM public.gate_entries
  WHERE id = p_gate_entry_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Gate entry not found';
  END IF;

  IF v_ge.status = 'EXITED' THEN
    out_result := 'ALREADY_EXITED';
    out_message := 'This truck has already exited';
    out_exit_time := v_ge.exit_time;
    PERFORM public._log_event('EXIT_REJECTED', out_result, v_ge.booking_id, v_ge.gate_pass_id, v_ge.id, v_ge.truck_id);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_ge.status IS DISTINCT FROM 'INSIDE' THEN
    out_result := 'INVALID_STATUS';
    out_message := 'Truck is not currently inside the plant';
    PERFORM public._log_event('EXIT_REJECTED', out_result, v_ge.booking_id, v_ge.gate_pass_id, v_ge.id, v_ge.truck_id);
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT ta.status INTO v_ta_status
  FROM public.truck_assignments ta
  WHERE ta.gate_entry_id = v_ge.id;

  IF v_ta_status IN ('ASSIGNED', 'LOADING') THEN
    out_result := 'LOADING_NOT_COMPLETE';
    out_message := 'Loading is not complete; exit not allowed';
    PERFORM public._log_event('EXIT_REJECTED', out_result, v_ge.booking_id, v_ge.gate_pass_id, v_ge.id, v_ge.truck_id);
    RETURN NEXT;
    RETURN;
  END IF;

  -- D1: without completed loading, a manager must have approved the exit
  v_without_loading := v_ta_status IS DISTINCT FROM 'COMPLETED';
  IF v_without_loading AND v_ge.exit_exception_at IS NULL THEN
    out_result := 'EXIT_NOT_APPROVED';
    out_message := 'Loading has not been completed. A manager must approve an exit without loading.';
    PERFORM public._log_event('EXIT_REJECTED', out_result, v_ge.booking_id, v_ge.gate_pass_id, v_ge.id, v_ge.truck_id);
    RETURN NEXT;
    RETURN;
  END IF;

  UPDATE public.gate_entries
  SET status = 'EXITED',
      exit_time = now(),
      exited_by = v_uid
  WHERE id = v_ge.id;

  UPDATE public.bookings
  SET status = 'COMPLETED'
  WHERE id = v_ge.booking_id
    AND status = 'BOOKED';

  PERFORM public._log_event('EXIT_RECORDED', 'EXITED', v_ge.booking_id, v_ge.gate_pass_id, v_ge.id, v_ge.truck_id,
                            NULL, NULL, jsonb_build_object('without_loading', v_without_loading));

  out_result := 'EXITED';
  out_message := CASE WHEN v_without_loading THEN 'Exit recorded (approved without loading)' ELSE 'Exit recorded' END;
  out_exit_time := now();

  RETURN NEXT;
END;
$function$;

create or replace function public.authorize_exit_without_loading(p_gate_entry_id uuid, p_reason text)
 returns table(out_gate_entry_id uuid, out_cancelled_assignment_id uuid, out_allocated integer)
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := btrim(coalesce(p_reason, ''));
  v_ge     public.gate_entries%rowtype;
  v_ta     public.truck_assignments%rowtype;
  v_cancelled uuid;
  v_allocated integer := 0;
begin
  if v_uid is null or public.current_app_role() is distinct from 'manager' then
    raise exception 'Only managers can approve an exit without loading' using errcode = '42501';
  end if;

  if length(v_reason) < 5 or length(v_reason) > 500 then
    raise exception 'Enter a reason between 5 and 500 characters';
  end if;

  -- lock order: gate entry -> assignment -> bay -> allocator (same first lock as record_truck_exit)
  select * into v_ge from public.gate_entries where id = p_gate_entry_id for update;
  if not found then
    raise exception 'Gate entry not found';
  end if;
  if v_ge.status is distinct from 'INSIDE' then
    raise exception 'Truck is not currently inside the plant';
  end if;
  if v_ge.exit_exception_at is not null then
    raise exception 'An exit without loading is already approved for this truck';
  end if;

  select * into v_ta from public.truck_assignments where gate_entry_id = v_ge.id for update;
  if found then
    if v_ta.status = 'LOADING' then
      raise exception 'Loading is in progress; the operator must complete it before the truck leaves';
    elsif v_ta.status = 'COMPLETED' then
      raise exception 'Loading is already complete; no approval is needed';
    elsif v_ta.status = 'ASSIGNED' then
      update public.truck_assignments
      set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_uid, cancel_reason = v_reason
      where id = v_ta.id;
      update public.loading_bays set status = 'AVAILABLE' where id = v_ta.loading_bay_id and status = 'OCCUPIED';
      v_cancelled := v_ta.id;
    end if;
  end if;

  update public.gate_entries
  set exit_exception_reason = v_reason, exit_exception_by = v_uid, exit_exception_at = now()
  where id = v_ge.id;

  perform public._log_event('EXIT_EXCEPTION_APPROVED', 'APPROVED', v_ge.booking_id, v_ge.gate_pass_id, v_ge.id,
                            v_ge.truck_id, v_cancelled, null, jsonb_build_object('reason', v_reason));

  if v_cancelled is not null then
    perform public._log_event('ASSIGNMENT_CANCELLED', 'CANCELLED', v_ge.booking_id, null, v_ge.id, v_ge.truck_id,
                              v_ta.id, v_ta.loading_bay_id, jsonb_build_object('reason', v_reason));
    v_allocated := public._allocate_bays();
  end if;

  out_gate_entry_id := v_ge.id;
  out_cancelled_assignment_id := v_cancelled;
  out_allocated := v_allocated;
  return next;
end;
$function$;

revoke execute on function public.authorize_exit_without_loading(uuid, text) from public, anon;
grant execute on function public.authorize_exit_without_loading(uuid, text) to authenticated, service_role;

-- --------------------------------------------------------------------------- bay maintenance (D5)
create or replace function public.set_bay_maintenance(p_bay_id uuid, p_in_maintenance boolean, p_reason text default null)
 returns table(out_bay_id uuid, out_status text, out_allocated integer)
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_bay public.loading_bays%rowtype;
  v_allocated integer := 0;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if v_uid is null or public.current_app_role() is distinct from 'manager' then
    raise exception 'Only managers can change bay maintenance' using errcode = '42501';
  end if;
  if p_in_maintenance is null then
    raise exception 'Choose whether the bay goes into or out of maintenance';
  end if;

  select * into v_bay from public.loading_bays where id = p_bay_id for update;
  if not found then
    raise exception 'Loading bay not found';
  end if;

  if p_in_maintenance then
    if v_bay.status = 'OCCUPIED' then
      raise exception 'Bay is occupied; it can go into maintenance once its truck has finished loading';
    elsif v_bay.status = 'MAINTENANCE' then
      raise exception 'Bay is already in maintenance';
    end if;
    update public.loading_bays set status = 'MAINTENANCE' where id = v_bay.id;
  else
    if v_bay.status is distinct from 'MAINTENANCE' then
      raise exception 'Bay is not in maintenance';
    end if;
    update public.loading_bays set status = 'AVAILABLE' where id = v_bay.id;
  end if;

  perform public._log_event('BAY_STATUS_CHANGED', case when p_in_maintenance then 'MAINTENANCE' else 'AVAILABLE' end,
                            null, null, null, null, null, v_bay.id,
                            jsonb_build_object('from', v_bay.status, 'reason', v_reason));

  if not p_in_maintenance then
    v_allocated := public._allocate_bays();
  end if;

  out_bay_id := v_bay.id;
  out_status := case when p_in_maintenance then 'MAINTENANCE' else 'AVAILABLE' end;
  out_allocated := v_allocated;
  return next;
end;
$function$;

revoke execute on function public.set_bay_maintenance(uuid, boolean, text) from public, anon;
grant execute on function public.set_bay_maintenance(uuid, boolean, text) to authenticated, service_role;

-- --------------------------------------------------------------------------- company approval (D4)
create or replace function public.approve_company(p_company_id uuid, p_approve boolean default true)
 returns table(out_company_id uuid, out_approved_at timestamp with time zone)
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid uuid := (select auth.uid());
  v_p public.profiles%rowtype;
begin
  if v_uid is null or public.current_app_role() is distinct from 'manager' then
    raise exception 'Only managers can approve companies' using errcode = '42501';
  end if;

  select * into v_p from public.profiles where id = p_company_id for update;
  if not found or v_p.role is distinct from 'transport_company' then
    raise exception 'Transport company not found';
  end if;

  if coalesce(p_approve, true) then
    update public.profiles set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, v_uid)
    where id = v_p.id
    returning approved_at into out_approved_at;
    perform public._log_event('COMPANY_APPROVED', 'APPROVED', null, null, null, null, null, null,
                              jsonb_build_object('company_id', v_p.id));
  else
    update public.profiles set approved_at = null, approved_by = null where id = v_p.id;
    out_approved_at := null;
    perform public._log_event('COMPANY_APPROVAL_REVOKED', 'REVOKED', null, null, null, null, null, null,
                              jsonb_build_object('company_id', v_p.id));
  end if;

  out_company_id := v_p.id;
  return next;
end;
$function$;

revoke execute on function public.approve_company(uuid, boolean) from public, anon;
grant execute on function public.approve_company(uuid, boolean) to authenticated, service_role;

-- --------------------------------------------------------------------------- manager statistics
drop function public.dashboard_stats();

create function public.dashboard_stats()
 returns table(
   total_trucks bigint, trucks_inside bigint, trucks_waiting bigint, trucks_assigned bigint,
   trucks_loading bigint, trucks_ready_to_exit bigint, entries_today bigint, exits_today bigint,
   bookings_today bigint, bookings_upcoming bigint, no_shows_today bigint,
   bays_available bigint, bays_occupied bigint, bays_maintenance bigint,
   avg_wait_minutes_today numeric, pending_company_approvals bigint, day_start timestamp with time zone)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_day_start timestamptz := (date_trunc('day', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata';
  v_day_end   timestamptz := v_day_start + interval '1 day';
begin
  if (select auth.uid()) is null or public.current_app_role() is distinct from 'manager' then
    raise exception 'Only managers can view dashboard statistics' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.trucks),
    (select count(*) from public.gate_entries where status = 'INSIDE'),
    (select count(*) from public.gate_entries ge where ge.status = 'INSIDE' and ge.exit_exception_at is null
       and not exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id)),
    (select count(*) from public.truck_assignments where status = 'ASSIGNED'),
    (select count(*) from public.truck_assignments where status = 'LOADING'),
    (select count(*) from public.gate_entries ge where ge.status = 'INSIDE'
       and (exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id and ta.status = 'COMPLETED')
            or (ge.exit_exception_at is not null
                and not exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id
                                and ta.status in ('ASSIGNED', 'LOADING'))))),
    (select count(*) from public.gate_entries where entry_time >= v_day_start and entry_time < v_day_end),
    (select count(*) from public.gate_entries where exit_time >= v_day_start and exit_time < v_day_end),
    (select count(*) from public.bookings where booked_slot >= v_day_start and booked_slot < v_day_end and status <> 'CANCELLED'),
    (select count(*) from public.bookings where status = 'BOOKED' and booked_slot > now()),
    (select count(*) from public.bookings where status = 'NO_SHOW' and booked_slot >= v_day_start and booked_slot < v_day_end),
    (select count(*) from public.loading_bays where status = 'AVAILABLE'),
    (select count(*) from public.loading_bays where status = 'OCCUPIED'),
    (select count(*) from public.loading_bays where status = 'MAINTENANCE'),
    (select round(avg(extract(epoch from (ta.assigned_at - ge.entry_time))) / 60.0, 1)
       from public.truck_assignments ta join public.gate_entries ge on ge.id = ta.gate_entry_id
       where ta.assigned_at >= v_day_start and ta.status <> 'CANCELLED'),
    (select count(*) from public.profiles where role = 'transport_company' and approved_at is null),
    v_day_start;
end;
$function$;

revoke execute on function public.dashboard_stats() from public, anon;
grant execute on function public.dashboard_stats() to authenticated, service_role;

-- --------------------------------------------------------------------------------------- views
create or replace view public.v_waiting_queue with (security_invoker = true) as
 select ge.id as gate_entry_id,
    ge.truck_id,
    t.registration_number,
    t.truck_type,
    ge.entry_time,
    now() - ge.entry_time as waiting_duration,
    row_number() over (order by ge.entry_time, ge.id) as queue_position
   from public.gate_entries ge
     join public.trucks t on t.id = ge.truck_id
  where ge.status = 'INSIDE'::text
    and ge.exit_exception_at is null
    and not (exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id));

create view public.v_inside_trucks with (security_invoker = true) as
 select ge.id as gate_entry_id,
    ge.truck_id,
    ge.booking_id,
    t.registration_number,
    t.truck_type,
    t.driver_name,
    ge.entry_time,
    ta.id as assignment_id,
    ta.status as assignment_status,
    lb.bay_name,
    ta.loading_started_at,
    ta.loading_completed_at,
    ge.exit_exception_at,
    ge.exit_exception_reason,
    case
      when ta.status = 'COMPLETED' then 'READY_TO_EXIT'
      when ge.exit_exception_at is not null and (ta.status is null or ta.status = 'CANCELLED') then 'EXIT_APPROVED'
      when ta.status = 'LOADING' then 'LOADING'
      when ta.status = 'ASSIGNED' then 'ASSIGNED'
      else 'WAITING'
    end as stage,
    coalesce(ta.status = 'COMPLETED', false)
      or (ge.exit_exception_at is not null and (ta.status is null or ta.status = 'CANCELLED')) as can_exit
   from public.gate_entries ge
     join public.trucks t on t.id = ge.truck_id
     left join public.truck_assignments ta on ta.gate_entry_id = ge.id
     left join public.loading_bays lb on lb.id = ta.loading_bay_id
  where ge.status = 'INSIDE'::text;

revoke all on public.v_inside_trucks from public, anon, authenticated;
grant select on public.v_inside_trucks to authenticated;
grant all on public.v_inside_trucks to service_role;

-- ---------------------------------------------------------------------------------- verification
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.is_approved_company()', 'public.authorize_exit_without_loading(uuid, text)',
    'public.set_bay_maintenance(uuid, boolean, text)', 'public.approve_company(uuid, boolean)',
    'public.dashboard_stats()', 'public.protect_active_truck_identity()'] loop
    if has_function_privilege('anon', f, 'EXECUTE') then
      raise exception 'verification failed: anon can execute %', f;
    end if;
  end loop;
  if has_table_privilege('anon', 'public.v_inside_trucks', 'SELECT')
     or has_table_privilege('authenticated', 'public.v_inside_trucks', 'INSERT') then
    raise exception 'verification failed: v_inside_trucks grants';
  end if;
  if not exists (select 1 from pg_class where oid = 'public.v_waiting_queue'::regclass and 'security_invoker=true' = any (reloptions))
     or not exists (select 1 from pg_class where oid = 'public.v_inside_trucks'::regclass and 'security_invoker=true' = any (reloptions)) then
    raise exception 'verification failed: views must use security_invoker';
  end if;
end $$;
