// Authoritative read queries, shared by server components (first render) and live client components
// (refresh after a Realtime event). Every query runs with the signed-in user's RLS policies.
// Each function throws on error so callers never mistake a failed query for "no data".

import type { GatePassClient, Views } from "@/lib/supabase/types";

function fail(scope: string, error: { code?: string; message?: string }): never {
  // The message is logged on the server or in the console; callers show their own safe text.
  throw new Error(`${scope} query failed (${error.code ?? "unknown"}): ${error.message ?? ""}`);
}

export type QueueRow = Views<"v_waiting_queue">;
export type InsideTruck = Views<"v_inside_trucks">;

export type Bay = {
  id: string;
  bay_name: string;
  status: string;
  supported_truck_type: string | null;
};

export type ActiveAssignment = {
  id: string;
  status: string;
  assigned_at: string;
  loading_started_at: string | null;
  gate_entry_id: string | null;
  truck: { registration_number: string; truck_type: string } | null;
  bay: { bay_name: string } | null;
};

export type GateActivity = {
  id: string;
  entry_time: string;
  exit_time: string | null;
  status: string;
  exit_exception_at: string | null;
  truck: { registration_number: string; truck_type: string } | null;
};

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export async function fetchWaitingQueue(supabase: GatePassClient): Promise<QueueRow[]> {
  const { data, error } = await supabase.from("v_waiting_queue").select("*").order("queue_position", { ascending: true });
  if (error) fail("waiting queue", error);
  return data ?? [];
}

export async function fetchInsideTrucks(supabase: GatePassClient): Promise<InsideTruck[]> {
  const { data, error } = await supabase.from("v_inside_trucks").select("*").order("entry_time", { ascending: true });
  if (error) fail("inside trucks", error);
  return data ?? [];
}

export async function fetchBays(supabase: GatePassClient): Promise<Bay[]> {
  const { data, error } = await supabase
    .from("loading_bays")
    .select("id, bay_name, status, supported_truck_type")
    .order("bay_name", { ascending: true });
  if (error) fail("loading bays", error);
  return data ?? [];
}

export async function fetchActiveAssignments(supabase: GatePassClient): Promise<ActiveAssignment[]> {
  const { data, error } = await supabase
    .from("truck_assignments")
    .select(
      "id, status, assigned_at, loading_started_at, gate_entry_id, trucks ( registration_number, truck_type ), loading_bays ( bay_name )",
    )
    .in("status", ["ASSIGNED", "LOADING"])
    .order("assigned_at", { ascending: true });
  if (error) fail("active assignments", error);
  return (data ?? []).map((row) => ({
    id: row.id,
    status: row.status,
    assigned_at: row.assigned_at,
    loading_started_at: row.loading_started_at,
    gate_entry_id: row.gate_entry_id,
    truck: one(row.trucks),
    bay: one(row.loading_bays),
  }));
}

/** Today's gate movements (IST day), newest first. */
export async function fetchGateActivityToday(supabase: GatePassClient, limit = 30): Promise<GateActivity[]> {
  const dayStart = istDayStartIso(new Date());
  const { data, error } = await supabase
    .from("gate_entries")
    .select("id, entry_time, exit_time, status, exit_exception_at, trucks ( registration_number, truck_type )")
    .or(`entry_time.gte.${dayStart},exit_time.gte.${dayStart}`)
    .order("entry_time", { ascending: false })
    .limit(limit);
  if (error) fail("gate activity", error);
  return (data ?? []).map((row) => ({
    id: row.id,
    entry_time: row.entry_time,
    exit_time: row.exit_time,
    status: row.status,
    exit_exception_at: row.exit_exception_at,
    truck: one(row.trucks),
  }));
}

/** Start of the current day in IST, as an ISO timestamp. */
export function istDayStartIso(now: Date): string {
  const IST_OFFSET_MS = 330 * 60 * 1000;
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);
  const midnightShifted = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate());
  return new Date(midnightShifted - IST_OFFSET_MS).toISOString();
}

// ------------------------------------------------------------------------------------------- manager
export type DashboardStats = {
  total_trucks: number;
  trucks_inside: number;
  trucks_waiting: number;
  trucks_assigned: number;
  trucks_loading: number;
  trucks_ready_to_exit: number;
  entries_today: number;
  exits_today: number;
  bookings_today: number;
  bookings_upcoming: number;
  no_shows_today: number;
  bays_available: number;
  bays_occupied: number;
  bays_maintenance: number;
  avg_wait_minutes_today: number | null;
  pending_company_approvals: number;
};

export type PendingCompany = { id: string; full_name: string | null; created_at: string | null };

export type ActivityEvent = {
  id: number;
  occurred_at: string;
  action: string;
  result: string | null;
  actor_role: string | null;
  details: unknown;
  truck: string | null;
  bay: string | null;
};

export type ManagerOverview = {
  stats: DashboardStats;
  bays: Bay[];
  inside: InsideTruck[];
  pendingCompanies: PendingCompany[];
  events: ActivityEvent[];
};

export async function fetchManagerOverview(supabase: GatePassClient): Promise<ManagerOverview> {
  const [statsRes, bays, inside, pendingRes, eventsRes] = await Promise.all([
    supabase.rpc("dashboard_stats"),
    fetchBays(supabase),
    fetchInsideTrucks(supabase),
    supabase
      .from("profiles")
      .select("id, full_name, created_at")
      .eq("role", "transport_company")
      .is("approved_at", null)
      .order("created_at", { ascending: true }),
    supabase
      .from("operational_events")
      .select("id, occurred_at, action, result, actor_role, details, truck_id, loading_bay_id")
      .order("occurred_at", { ascending: false })
      .limit(30),
  ]);
  if (statsRes.error) fail("dashboard stats", statsRes.error);
  if (pendingRes.error) fail("pending companies", pendingRes.error);
  if (eventsRes.error) fail("operational events", eventsRes.error);

  const row = statsRes.data?.[0];
  if (!row) throw new Error("dashboard stats returned no row");

  // Resolve truck registrations and bay names for the event feed in two small lookups.
  const events = eventsRes.data ?? [];
  const truckIds = [...new Set(events.map((e) => e.truck_id).filter((v): v is string => !!v))];
  const truckNames = new Map<string, string>();
  if (truckIds.length > 0) {
    const { data: trucks, error } = await supabase.from("trucks").select("id, registration_number").in("id", truckIds);
    if (error) fail("event trucks", error);
    for (const t of trucks ?? []) truckNames.set(t.id, t.registration_number);
  }
  const bayNames = new Map(bays.map((b) => [b.id, b.bay_name]));

  return {
    stats: {
      total_trucks: Number(row.total_trucks),
      trucks_inside: Number(row.trucks_inside),
      trucks_waiting: Number(row.trucks_waiting),
      trucks_assigned: Number(row.trucks_assigned),
      trucks_loading: Number(row.trucks_loading),
      trucks_ready_to_exit: Number(row.trucks_ready_to_exit),
      entries_today: Number(row.entries_today),
      exits_today: Number(row.exits_today),
      bookings_today: Number(row.bookings_today),
      bookings_upcoming: Number(row.bookings_upcoming),
      no_shows_today: Number(row.no_shows_today),
      bays_available: Number(row.bays_available),
      bays_occupied: Number(row.bays_occupied),
      bays_maintenance: Number(row.bays_maintenance),
      avg_wait_minutes_today: row.avg_wait_minutes_today === null ? null : Number(row.avg_wait_minutes_today),
      pending_company_approvals: Number(row.pending_company_approvals),
    },
    bays,
    inside,
    pendingCompanies: pendingRes.data ?? [],
    events: events.map((e) => ({
      id: e.id,
      occurred_at: e.occurred_at,
      action: e.action,
      result: e.result,
      actor_role: e.actor_role,
      details: e.details,
      truck: e.truck_id ? (truckNames.get(e.truck_id) ?? null) : null,
      bay: e.loading_bay_id ? (bayNames.get(e.loading_bay_id) ?? null) : null,
    })),
  };
}

// ------------------------------------------------------------------------------------------- operator
export type OperatorBoard = { queue: QueueRow[]; bays: Bay[]; assignments: ActiveAssignment[] };

export async function fetchOperatorBoard(supabase: GatePassClient): Promise<OperatorBoard> {
  const [queue, bays, assignments] = await Promise.all([
    fetchWaitingQueue(supabase),
    fetchBays(supabase),
    fetchActiveAssignments(supabase),
  ]);
  return { queue, bays, assignments };
}

// ------------------------------------------------------------------------------------------- guard
export type GuardBoard = { inside: InsideTruck[]; activity: GateActivity[] };

export async function fetchGuardBoard(supabase: GatePassClient): Promise<GuardBoard> {
  const [inside, activity] = await Promise.all([fetchInsideTrucks(supabase), fetchGateActivityToday(supabase)]);
  return { inside, activity };
}
