import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchManagerOverview, type ManagerOverview } from "@/lib/queries/operations";
import { PageShell, Notice } from "@/components/page-shell";
import { ManagerBoard } from "./manager-board";

export const instant = false;

const EMPTY: ManagerOverview = {
  stats: {
    total_trucks: 0, trucks_inside: 0, trucks_waiting: 0, trucks_assigned: 0, trucks_loading: 0, trucks_ready_to_exit: 0,
    entries_today: 0, exits_today: 0, bookings_today: 0, bookings_upcoming: 0, no_shows_today: 0,
    bays_available: 0, bays_occupied: 0, bays_maintenance: 0, avg_wait_minutes_today: null, pending_company_approvals: 0,
  },
  bays: [],
  inside: [],
  pendingCompanies: [],
  events: [],
};

export default async function ManagerDashboard() {
  const { user, profile } = await requireRole("manager");
  const supabase = await createClient();

  let initial = EMPTY;
  let loadError = false;
  try {
    initial = await fetchManagerOverview(supabase);
  } catch (error) {
    console.error("[manager] initial load failed", error);
    loadError = true;
  }

  return (
    <PageShell
      role="manager"
      current="/manager/dashboard"
      title="Plant overview"
      subtitle="Live yard status, bay control, exit exceptions, company approvals and the audit trail."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      {loadError && (
        <div className="mb-4">
          <Notice kind="error">The overview could not be loaded. It will retry when the connection recovers.</Notice>
        </div>
      )}
      <ManagerBoard initial={initial} fresh={!loadError} />
    </PageShell>
  );
}
