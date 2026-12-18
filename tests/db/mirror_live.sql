
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
-- Same definition Supabase uses for auth.uid()
create or replace function auth.uid() returns uuid language sql stable as $f$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')), '')::uuid
$f$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public;


create table public.profiles (
  created_at timestamp with time zone default now(),
  full_name text,
  id uuid not null,
  role text default 'transport_company'::text not null
);

create table public.trucks (
  created_at timestamp with time zone default now(),
  driver_name text not null,
  driver_phone text not null,
  id uuid default gen_random_uuid() not null,
  registration_number text not null,
  transport_company_id uuid not null,
  truck_type text not null
);

create table public.bookings (
  booked_slot timestamp with time zone not null,
  created_at timestamp with time zone default now(),
  id uuid default gen_random_uuid() not null,
  status text default 'BOOKED'::text not null,
  truck_id uuid not null
);

create table public.gate_passes (
  booking_id uuid not null,
  expires_at timestamp with time zone not null,
  id uuid default gen_random_uuid() not null,
  issued_at timestamp with time zone default now() not null,
  status text default 'ACTIVE'::text not null,
  token_hash text not null,
  used_at timestamp with time zone
);

create table public.loading_bays (
  bay_name text not null,
  id uuid default gen_random_uuid() not null,
  status text default 'AVAILABLE'::text not null,
  supported_truck_type text
);

create table public.gate_entries (
  booking_id uuid not null,
  entered_by uuid,
  entry_time timestamp with time zone default now() not null,
  exit_time timestamp with time zone,
  exited_by uuid,
  gate_pass_id uuid not null,
  id uuid default gen_random_uuid() not null,
  status text default 'INSIDE'::text not null,
  truck_id uuid not null
);

create table public.truck_assignments (
  assigned_at timestamp with time zone default now() not null,
  gate_entry_id uuid,
  id uuid default gen_random_uuid() not null,
  loading_bay_id uuid not null,
  loading_completed_at timestamp with time zone,
  loading_started_at timestamp with time zone,
  status text default 'ASSIGNED'::text not null,
  truck_id uuid not null
);

alter table public.bookings add constraint bookings_pkey PRIMARY KEY (id);

alter table public.gate_entries add constraint gate_entries_pkey PRIMARY KEY (id);

alter table public.gate_passes add constraint gate_passes_pkey PRIMARY KEY (id);

alter table public.loading_bays add constraint loading_bays_pkey PRIMARY KEY (id);

alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);

alter table public.truck_assignments add constraint truck_assignments_pkey PRIMARY KEY (id);

alter table public.trucks add constraint trucks_pkey PRIMARY KEY (id);

alter table public.gate_entries add constraint gate_entries_gate_pass_id_key UNIQUE (gate_pass_id);

alter table public.gate_passes add constraint gate_passes_booking_id_key UNIQUE (booking_id);

alter table public.gate_passes add constraint gate_passes_token_hash_key UNIQUE (token_hash);

alter table public.loading_bays add constraint loading_bays_bay_name_key UNIQUE (bay_name);

alter table public.trucks add constraint trucks_registration_number_key UNIQUE (registration_number);

alter table public.bookings add constraint bookings_status_check CHECK ((status = ANY (ARRAY['BOOKED'::text, 'CANCELLED'::text, 'COMPLETED'::text])));

alter table public.gate_entries add constraint gate_entries_exit_after_entry CHECK (((exit_time IS NULL) OR (exit_time >= entry_time)));

alter table public.gate_entries add constraint gate_entries_exit_consistency CHECK (((status = 'EXITED'::text) = (exit_time IS NOT NULL)));

alter table public.gate_entries add constraint gate_entries_status_check CHECK ((status = ANY (ARRAY['INSIDE'::text, 'EXITED'::text])));

alter table public.gate_passes add constraint gate_passes_expiry_after_issue CHECK ((expires_at > issued_at));

alter table public.gate_passes add constraint gate_passes_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'USED'::text, 'EXPIRED'::text, 'CANCELLED'::text])));

alter table public.gate_passes add constraint gate_passes_used_consistency CHECK (((status = 'USED'::text) = (used_at IS NOT NULL)));

alter table public.loading_bays add constraint loading_bays_status_check CHECK ((status = ANY (ARRAY['AVAILABLE'::text, 'OCCUPIED'::text, 'MAINTENANCE'::text])));

alter table public.loading_bays add constraint loading_bays_type_check CHECK (((supported_truck_type IS NULL) OR (supported_truck_type = ANY (ARRAY['FLATBED'::text, 'TRAILER'::text, 'TIPPER'::text]))));

alter table public.profiles add constraint profiles_role_check CHECK ((role = ANY (ARRAY['transport_company'::text, 'security_guard'::text, 'loading_operator'::text, 'manager'::text])));

alter table public.truck_assignments add constraint truck_assignments_lifecycle_check CHECK ((((status = 'ASSIGNED'::text) AND (loading_started_at IS NULL) AND (loading_completed_at IS NULL)) OR ((status = 'LOADING'::text) AND (loading_started_at IS NOT NULL) AND (loading_completed_at IS NULL)) OR ((status = 'COMPLETED'::text) AND (loading_started_at IS NOT NULL) AND (loading_completed_at IS NOT NULL) AND (loading_completed_at >= loading_started_at))));

alter table public.truck_assignments add constraint truck_assignments_status_check CHECK ((status = ANY (ARRAY['ASSIGNED'::text, 'LOADING'::text, 'COMPLETED'::text])));

alter table public.trucks add constraint trucks_driver_name_not_blank CHECK ((length(btrim(driver_name)) > 0));

alter table public.trucks add constraint trucks_driver_phone_format CHECK ((driver_phone ~ '^[+0-9][0-9 +-]{6,18}$'::text));

alter table public.trucks add constraint trucks_registration_not_blank CHECK ((length(btrim(registration_number)) >= 4));

alter table public.trucks add constraint trucks_truck_type_check CHECK ((truck_type = ANY (ARRAY['FLATBED'::text, 'TRAILER'::text, 'TIPPER'::text])));

alter table public.bookings add constraint bookings_truck_id_fkey FOREIGN KEY (truck_id) REFERENCES public.trucks(id);

alter table public.gate_entries add constraint gate_entries_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id);

alter table public.gate_entries add constraint gate_entries_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.profiles(id);

alter table public.gate_entries add constraint gate_entries_exited_by_fkey FOREIGN KEY (exited_by) REFERENCES public.profiles(id);

alter table public.gate_entries add constraint gate_entries_gate_pass_id_fkey FOREIGN KEY (gate_pass_id) REFERENCES public.gate_passes(id);

alter table public.gate_entries add constraint gate_entries_truck_id_fkey FOREIGN KEY (truck_id) REFERENCES public.trucks(id);

alter table public.gate_passes add constraint gate_passes_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.bookings(id);

alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

alter table public.truck_assignments add constraint truck_assignments_gate_entry_id_fkey FOREIGN KEY (gate_entry_id) REFERENCES public.gate_entries(id);

alter table public.truck_assignments add constraint truck_assignments_loading_bay_id_fkey FOREIGN KEY (loading_bay_id) REFERENCES public.loading_bays(id);

alter table public.truck_assignments add constraint truck_assignments_truck_id_fkey FOREIGN KEY (truck_id) REFERENCES public.trucks(id);

alter table public.trucks add constraint trucks_transport_company_id_fkey FOREIGN KEY (transport_company_id) REFERENCES public.profiles(id);

CREATE INDEX bookings_slot_idx ON public.bookings USING btree (booked_slot);

CREATE INDEX bookings_status_slot_idx ON public.bookings USING btree (status, booked_slot);

CREATE INDEX bookings_truck_idx ON public.bookings USING btree (truck_id);

CREATE UNIQUE INDEX bookings_unique_open_truck_slot ON public.bookings USING btree (truck_id, booked_slot) WHERE (status = 'BOOKED'::text);

CREATE INDEX gate_entries_entry_time_idx ON public.gate_entries USING btree (entry_time DESC);

CREATE INDEX gate_entries_status_idx ON public.gate_entries USING btree (status);

CREATE UNIQUE INDEX one_active_entry_per_truck ON public.gate_entries USING btree (truck_id) WHERE (status = 'INSIDE'::text);

CREATE INDEX gate_passes_status_expiry_idx ON public.gate_passes USING btree (status, expires_at);

CREATE INDEX assignments_status_idx ON public.truck_assignments USING btree (status);

CREATE UNIQUE INDEX one_active_assignment_per_bay ON public.truck_assignments USING btree (loading_bay_id) WHERE (status = ANY (ARRAY['ASSIGNED'::text, 'LOADING'::text]));

CREATE UNIQUE INDEX one_active_assignment_per_truck ON public.truck_assignments USING btree (truck_id) WHERE (status = ANY (ARRAY['ASSIGNED'::text, 'LOADING'::text]));

CREATE UNIQUE INDEX truck_assignments_gate_entry_uidx ON public.truck_assignments USING btree (gate_entry_id) WHERE (gate_entry_id IS NOT NULL);

CREATE INDEX trucks_company_idx ON public.trucks USING btree (transport_company_id);

CREATE OR REPLACE FUNCTION public.current_app_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p.role from public.profiles p where p.id = (select auth.uid())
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

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    INSERT INTO public.profiles (id)
    VALUES (NEW.id)
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if auth.uid() is not null
     and (new.role is distinct from old.role or new.id is distinct from old.id) then
    raise exception 'Role and id can only be changed by an administrator' using errcode = '42501';
  end if;
  return new;
end;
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

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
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

revoke execute on all functions in schema public from public;

create view public.v_waiting_queue as SELECT ge.id AS gate_entry_id,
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

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE TRIGGER profiles_protect_privileged_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_columns();

alter table public.bookings enable row level security;

alter table public.gate_entries enable row level security;

alter table public.gate_passes enable row level security;

alter table public.loading_bays enable row level security;

alter table public.profiles enable row level security;

alter table public.truck_assignments enable row level security;

alter table public.trucks enable row level security;

create policy bookings_select_own on public.bookings as permissive for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM trucks t
  WHERE ((t.id = bookings.truck_id) AND (t.transport_company_id = ( SELECT auth.uid() AS uid))))));

create policy bookings_select_staff on public.bookings as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'manager'::text])));

create policy gate_entries_select_own on public.gate_entries as permissive for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM trucks t
  WHERE ((t.id = gate_entries.truck_id) AND (t.transport_company_id = ( SELECT auth.uid() AS uid))))));

create policy gate_entries_select_staff on public.gate_entries as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'loading_operator'::text, 'manager'::text])));

create policy gate_passes_select_own on public.gate_passes as permissive for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM (bookings b
     JOIN trucks t ON ((t.id = b.truck_id)))
  WHERE ((b.id = gate_passes.booking_id) AND (t.transport_company_id = ( SELECT auth.uid() AS uid))))));

create policy gate_passes_select_staff on public.gate_passes as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'manager'::text])));

create policy loading_bays_select_staff on public.loading_bays as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'loading_operator'::text, 'manager'::text])));

create policy profiles_select_manager on public.profiles as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = 'manager'::text));

create policy profiles_select_own on public.profiles as permissive for SELECT to authenticated using ((id = ( SELECT auth.uid() AS uid)));

create policy profiles_update_own on public.profiles as permissive for UPDATE to authenticated using ((id = ( SELECT auth.uid() AS uid))) with check ((id = ( SELECT auth.uid() AS uid)));

create policy truck_assignments_select_own on public.truck_assignments as permissive for SELECT to authenticated using ((EXISTS ( SELECT 1
   FROM trucks t
  WHERE ((t.id = truck_assignments.truck_id) AND (t.transport_company_id = ( SELECT auth.uid() AS uid))))));

create policy truck_assignments_select_staff on public.truck_assignments as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'loading_operator'::text, 'manager'::text])));

create policy trucks_delete_own on public.trucks as permissive for DELETE to authenticated using (((transport_company_id = ( SELECT auth.uid() AS uid)) AND (( SELECT current_app_role() AS current_app_role) = 'transport_company'::text)));

create policy trucks_insert_own on public.trucks as permissive for INSERT to authenticated with check (((transport_company_id = ( SELECT auth.uid() AS uid)) AND (( SELECT current_app_role() AS current_app_role) = 'transport_company'::text)));

create policy trucks_select_own on public.trucks as permissive for SELECT to authenticated using ((transport_company_id = ( SELECT auth.uid() AS uid)));

create policy trucks_select_staff on public.trucks as permissive for SELECT to authenticated using ((( SELECT current_app_role() AS current_app_role) = ANY (ARRAY['security_guard'::text, 'loading_operator'::text, 'manager'::text])));

create policy trucks_update_own on public.trucks as permissive for UPDATE to authenticated using (((transport_company_id = ( SELECT auth.uid() AS uid)) AND (( SELECT current_app_role() AS current_app_role) = 'transport_company'::text))) with check ((transport_company_id = ( SELECT auth.uid() AS uid)));

grant SELECT on public.bookings to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.bookings to service_role;

grant SELECT on public.gate_entries to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.gate_entries to service_role;

grant SELECT on public.gate_passes to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.gate_passes to service_role;

grant SELECT on public.loading_bays to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.loading_bays to service_role;

grant SELECT on public.profiles to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.profiles to service_role;

grant SELECT on public.truck_assignments to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.truck_assignments to service_role;

grant DELETE,INSERT,SELECT,UPDATE on public.trucks to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.trucks to service_role;

grant SELECT on public.v_waiting_queue to authenticated;

grant DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE on public.v_waiting_queue to service_role;

grant EXECUTE on function public._allocate_bays() to service_role;

grant EXECUTE on function public.allocate_loading_bays() to authenticated;

grant EXECUTE on function public.allocate_loading_bays() to service_role;

grant EXECUTE on function public.cancel_booking(uuid) to service_role;

grant EXECUTE on function public.cancel_booking(uuid) to authenticated;

grant EXECUTE on function public.complete_loading(uuid) to authenticated;

grant EXECUTE on function public.complete_loading(uuid) to service_role;

grant EXECUTE on function public.create_booking_with_pass(uuid, timestamp with time zone) to authenticated;

grant EXECUTE on function public.create_booking_with_pass(uuid, timestamp with time zone) to service_role;

grant EXECUTE on function public.current_app_role() to authenticated;

grant EXECUTE on function public.current_app_role() to service_role;

grant EXECUTE on function public.dashboard_stats() to service_role;

grant EXECUTE on function public.dashboard_stats() to authenticated;

grant EXECUTE on function public.handle_new_user() to service_role;

grant EXECUTE on function public.protect_profile_privileged_columns() to service_role;

grant EXECUTE on function public.record_truck_exit(uuid) to service_role;

grant EXECUTE on function public.record_truck_exit(uuid) to authenticated;

grant EXECUTE on function public.reissue_gate_pass(uuid) to service_role;

grant EXECUTE on function public.reissue_gate_pass(uuid) to authenticated;

grant EXECUTE on function public.rls_auto_enable() to service_role;

grant EXECUTE on function public.scan_gate_pass(text) to authenticated;

grant EXECUTE on function public.scan_gate_pass(text) to service_role;

grant EXECUTE on function public.start_loading(uuid) to authenticated;

grant EXECUTE on function public.start_loading(uuid) to service_role;

create publication supabase_realtime for table public.bookings, public.gate_entries, public.gate_passes, public.loading_bays, public.truck_assignments, public.trucks;
