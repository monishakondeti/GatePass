import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchOperatorBoard, type OperatorBoard as Board } from "@/lib/queries/operations";
import { PageShell, Notice } from "@/components/page-shell";
import { OperatorBoard } from "./operator-board";

export const instant = false;

export default async function OperatorDashboard() {
  const { user, profile } = await requireRole("loading_operator");
  const supabase = await createClient();

  let initial: Board = { queue: [], bays: [], assignments: [] };
  let loadError = false;
  try {
    initial = await fetchOperatorBoard(supabase);
  } catch (error) {
    console.error("[operator] initial load failed", error);
    loadError = true;
  }

  return (
    <PageShell
      role="loading_operator"
      current="/operator/dashboard"
      title="Loading operations"
      subtitle="Start and complete loading for trucks at bays, and watch the waiting queue."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      {loadError && (
        <div className="mb-4">
          <Notice kind="error">The loading board could not be loaded. It will retry when the connection recovers.</Notice>
        </div>
      )}
      <OperatorBoard initial={initial} fresh={!loadError} />
    </PageShell>
  );
}
