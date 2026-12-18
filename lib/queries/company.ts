import type { GatePassClient } from "@/lib/supabase/types";

function fail(scope: string, error: { code?: string; message?: string }): never {
  throw new Error(`${scope} query failed (${error.code ?? "unknown"}): ${error.message ?? ""}`);
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export const BOOKINGS_PAGE_SIZE = 25;

export type CompanyBooking = {
  id: string;
  booked_slot: string;
  status: string;
  created_at: string | null;
  truck: { registration_number: string; truck_type: string } | null;
  pass: { status: string; expires_at: string } | null;
};

export type CompanyBookingsPage = { rows: CompanyBooking[]; hasMore: boolean };

/**
 * The company's bookings, newest slot first. RLS limits rows to the company's own trucks.
 * `limit` grows with "Load more"; live refreshes re-read the same window so loaded rows stay current.
 */
export async function fetchCompanyBookings(supabase: GatePassClient, limit: number): Promise<CompanyBookingsPage> {
  const capped = Math.min(Math.max(limit, BOOKINGS_PAGE_SIZE), 500);
  const { data, error } = await supabase
    .from("bookings")
    .select("id, booked_slot, status, created_at, trucks ( registration_number, truck_type ), gate_passes ( status, expires_at )")
    .order("booked_slot", { ascending: false })
    .order("id", { ascending: false })
    .limit(capped + 1);
  if (error) fail("company bookings", error);
  const rows = (data ?? []).map((row) => ({
    id: row.id,
    booked_slot: row.booked_slot,
    status: row.status,
    created_at: row.created_at,
    truck: one(row.trucks),
    pass: one(row.gate_passes),
  }));
  return { rows: rows.slice(0, capped), hasMore: rows.length > capped };
}

export type CompanyOverview = {
  approved: boolean;
  trucks: number;
  upcoming: number;
  inside: number;
  noShows: number;
};

export async function fetchCompanyOverview(supabase: GatePassClient, userId: string): Promise<CompanyOverview> {
  const nowIso = new Date().toISOString();
  const [profile, trucks, upcoming, inside, noShows] = await Promise.all([
    supabase.from("profiles").select("approved_at").eq("id", userId).maybeSingle(),
    supabase.from("trucks").select("id", { count: "exact", head: true }).eq("transport_company_id", userId),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", "BOOKED").gt("booked_slot", nowIso),
    supabase.from("gate_entries").select("id", { count: "exact", head: true }).eq("status", "INSIDE"),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("status", "NO_SHOW"),
  ]);
  for (const [scope, res] of [
    ["profile", profile],
    ["trucks", trucks],
    ["upcoming", upcoming],
    ["inside", inside],
    ["no-shows", noShows],
  ] as const) {
    if (res.error) fail(`company ${scope}`, res.error);
  }
  return {
    approved: !!profile.data?.approved_at,
    trucks: trucks.count ?? 0,
    upcoming: upcoming.count ?? 0,
    inside: inside.count ?? 0,
    noShows: noShows.count ?? 0,
  };
}
