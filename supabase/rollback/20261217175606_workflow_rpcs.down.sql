-- ROLLBACK of 20261217175606_workflow_rpcs
-- Restores every RPC, the view and the policy exactly as exported from the live project on 2026-12-17,
-- and removes the objects the migration added. Run 20261217175847 rollback first.
-- If any exit-without-loading approvals or CANCELLED assignments exist, they stay in the data (the
-- columns are removed only by the 20261217173654 rollback).


drop view if exists public.v_inside_trucks;

create or replace view public.v_waiting_queue with (security_invoker = true) as
SELECT ge.id AS gate_entry_id,
    ge.truck_id,
    t.registration_number,
    t.truck_type,
    ge.entry_time,
    now() - ge.entry_time AS waiting_duration,
    row_number() OVER (ORDER BY ge.entry_time, ge.id) AS queue_position
   FROM gate_entries ge
     JOIN trucks t ON t.id = ge.truck_id
  WHERE ge.status = 'INSIDE'::text AND NOT (EXISTS ( SELECT 1
           FROM truck_assignments ta
          WHERE ta.gate_entry_id = ge.id));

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

  IF (
    SELECT count(*)
    FROM public.bookings b
    WHERE b.booked_slot = p_slot
      AND b.status = 'BOOKED'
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

  RETURN QUERY
  SELECT v_gp.id, v_token, v_gp.expires_at;
END;
$function$;

CREATE OR REPLACE FUNCTION public.scan_gate_pass(p_token text)
 RETURNS TABLE(out_result text, out_message text, out_gate_entry_id uuid, out_truck_id uuid, out_registration_number text, out_truck_type text, out_entry_time timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid   uuid := (SELECT auth.uid());
  v_hash  text;
  v_gp    public.gate_passes%rowtype;
  v_bk    public.bookings%rowtype;
  v_tr    public.trucks%rowtype;
  v_entry public.gate_entries%rowtype;
BEGIN
  IF v_uid IS NULL OR public.current_app_role() IS DISTINCT FROM 'security_guard' THEN
    RAISE EXCEPTION 'Only security guards can scan gate passes'
      USING errcode = '42501';
  END IF;

  IF p_token IS NULL OR length(btrim(p_token)) = 0 THEN
    out_result := 'INVALID';
    out_message := 'Empty QR code';
    RETURN NEXT;
    RETURN;
  END IF;

  v_hash := encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex');

  SELECT * INTO v_gp
  FROM public.gate_passes
  WHERE token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    out_result := 'INVALID';
    out_message := 'Gate pass not recognised';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_gp.status = 'USED' THEN
    out_result := 'USED';
    out_message := 'This gate pass has already been used';
    RETURN NEXT;
    RETURN;
  ELSIF v_gp.status = 'CANCELLED' THEN
    out_result := 'CANCELLED';
    out_message := 'This gate pass was cancelled';
    RETURN NEXT;
    RETURN;
  ELSIF v_gp.status = 'EXPIRED' THEN
    out_result := 'EXPIRED';
    out_message := 'This gate pass has expired';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_gp.expires_at IS NULL OR v_gp.expires_at <= now() THEN
    UPDATE public.gate_passes
    SET status = 'EXPIRED'
    WHERE id = v_gp.id;

    out_result := 'EXPIRED';
    out_message := 'This gate pass has expired';
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO v_bk
  FROM public.bookings
  WHERE id = v_gp.booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    out_result := 'BOOKING_INVALID';
    out_message := 'Booking not found';
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_bk.status IS DISTINCT FROM 'BOOKED' THEN
    out_result := 'BOOKING_INVALID';
    out_message := 'Booking is ' || COALESCE(v_bk.status, 'UNKNOWN');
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

  PERFORM public._allocate_bays();

  out_result := 'ENTERED';
  out_message := 'Entry recorded; truck added to the queue';
  out_gate_entry_id := v_entry.id;
  out_truck_id := v_tr.id;
  out_registration_number := v_tr.registration_number;
  out_truck_type := v_tr.truck_type;
  out_entry_time := v_entry.entry_time;

  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public._allocate_bays()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_count  integer := 0;
  v_bay_id uuid;
  w        record;
begin
  -- one allocator at a time; prevents two requests from grabbing the same bay
  perform pg_advisory_xact_lock(hashtext('allocate_bays'));

  for w in
    select ge.id as entry_id, ge.truck_id, t.truck_type
    from public.gate_entries ge
    join public.trucks t on t.id = ge.truck_id
    where ge.status = 'INSIDE'
      and not exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id)
    order by ge.entry_time, ge.id                      -- FIFO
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
    values (w.truck_id, v_bay_id, w.entry_id);

    update public.loading_bays set status = 'OCCUPIED' where id = v_bay_id;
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
DECLARE
    v_role text;
BEGIN
    IF (SELECT auth.uid()) IS NULL THEN
        RAISE EXCEPTION 'Not authorised'
            USING ERRCODE = '42501';
    END IF;

    v_role := public.current_app_role();

    IF v_role IS DISTINCT FROM 'loading_operator'
       AND v_role IS DISTINCT FROM 'manager' THEN
        RAISE EXCEPTION 'Not authorised'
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

  PERFORM public._allocate_bays();

  RETURN v_a;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_truck_exit(p_gate_entry_id uuid)
 RETURNS TABLE(out_result text, out_message text, out_exit_time timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_ge public.gate_entries%rowtype;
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
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_ge.status IS DISTINCT FROM 'INSIDE' THEN
    out_result := 'INVALID_STATUS';
    out_message := 'Truck is not currently inside the plant';
    RETURN NEXT;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.truck_assignments ta
    WHERE ta.gate_entry_id = v_ge.id
      AND ta.status IN ('ASSIGNED', 'LOADING')
  ) THEN
    out_result := 'LOADING_NOT_COMPLETE';
    out_message := 'Loading is not complete; exit not allowed';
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

  out_result := 'EXITED';
  out_message := 'Exit recorded';
  out_exit_time := now();

  RETURN NEXT;
END;
$function$;

drop function if exists public.dashboard_stats();

CREATE OR REPLACE FUNCTION public.dashboard_stats()
 RETURNS TABLE(total_trucks bigint, trucks_inside bigint, trucks_waiting bigint, trucks_assigned bigint, trucks_loading bigint, loading_completed bigint, trucks_exited bigint, bays_available bigint, bays_occupied bigint, bays_maintenance bigint, avg_wait_minutes numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null or public.current_app_role() is distinct from 'manager' then
    raise exception 'Only managers can view dashboard statistics' using errcode = '42501';
  end if;

  return query
  select
    (select count(*) from public.trucks),
    (select count(*) from public.gate_entries where status = 'INSIDE'),
    (select count(*) from public.gate_entries ge where ge.status = 'INSIDE'
       and not exists (select 1 from public.truck_assignments ta where ta.gate_entry_id = ge.id)),
    (select count(*) from public.truck_assignments where status = 'ASSIGNED'),
    (select count(*) from public.truck_assignments where status = 'LOADING'),
    (select count(*) from public.truck_assignments where status = 'COMPLETED'),
    (select count(*) from public.gate_entries where status = 'EXITED'),
    (select count(*) from public.loading_bays where status = 'AVAILABLE'),
    (select count(*) from public.loading_bays where status = 'OCCUPIED'),
    (select count(*) from public.loading_bays where status = 'MAINTENANCE'),
    (select round(avg(extract(epoch from (ta.assigned_at - ge.entry_time))) / 60.0, 1)
       from public.truck_assignments ta join public.gate_entries ge on ge.id = ta.gate_entry_id);
end;
$function$;

revoke execute on function public.dashboard_stats() from public, anon;
grant execute on function public.dashboard_stats() to authenticated, service_role;

alter policy trucks_insert_own on public.trucks
  with check (((transport_company_id = ( SELECT auth.uid() AS uid)) AND (( SELECT current_app_role() AS current_app_role) = 'transport_company'::text)));

drop trigger if exists trucks_protect_active_identity on public.trucks;

drop function if exists public.protect_active_truck_identity();

drop function if exists public.authorize_exit_without_loading(uuid, text);

drop function if exists public.set_bay_maintenance(uuid, boolean, text);

drop function if exists public.approve_company(uuid, boolean);

drop function if exists public.is_approved_company();
