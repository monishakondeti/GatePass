import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { PageShell, Notice } from "@/components/page-shell";
import { RegisterTruckForm, TruckList, type TruckRow } from "./truck-forms";

export const instant = false;

export default async function TrucksPage() {
  const { user, profile } = await requireRole("transport_company");
  const supabase = await createClient();
  const approved = !!profile.approved_at;

  const [trucksRes, openBookingsRes, insideRes] = await Promise.all([
    supabase
      .from("trucks")
      .select("id, registration_number, truck_type, driver_name, driver_phone")
      .eq("transport_company_id", user.id)
      .order("registration_number"),
    supabase.from("bookings").select("truck_id").eq("status", "BOOKED"),
    supabase.from("gate_entries").select("truck_id").eq("status", "INSIDE"),
  ]);
  const loadError = trucksRes.error || openBookingsRes.error || insideRes.error;
  if (loadError) console.error("[company-trucks] load failed", loadError.code, loadError.message);

  // Mirrors the database lock (D7) so the form can explain it up front; the trigger is what enforces it.
  const lockedIds = new Set([...(openBookingsRes.data ?? []), ...(insideRes.data ?? [])].map((r) => r.truck_id));
  const trucks: TruckRow[] = (trucksRes.data ?? []).map((t) => ({ ...t, locked: lockedIds.has(t.id) }));

  return (
    <PageShell
      role="transport_company"
      current="/company/trucks"
      title="Trucks"
      subtitle="Register your trucks and keep driver details up to date."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      {!approved && (
        <div className="mb-6">
          <Notice kind="warning">Your company account is awaiting manager approval. You can register trucks and book slots once it is approved.</Notice>
        </div>
      )}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold">Register a truck</h2>
        <RegisterTruckForm approved={approved} />
      </section>
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold">Your trucks ({trucks.length})</h2>
        {loadError ? <p role="alert" className="mt-3 text-sm text-red-700">Unable to load your trucks. Refresh the page to try again.</p> : <TruckList trucks={trucks} />}
      </section>
    </PageShell>
  );
}
