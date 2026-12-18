import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchGuardBoard, type GuardBoard } from "@/lib/queries/operations";
import { PageShell, Notice } from "@/components/page-shell";
import { GuardWorkspace } from "./guard-workspace";

export const instant = false;

export default async function GuardDashboard() {
  const { user, profile } = await requireRole("security_guard");
  const supabase = await createClient();

  let initial: GuardBoard = { inside: [], activity: [] };
  let loadError = false;
  try {
    initial = await fetchGuardBoard(supabase);
  } catch (error) {
    console.error("[guard] initial load failed", error);
    loadError = true;
  }

  return (
    <PageShell
      role="security_guard"
      current="/guard/dashboard"
      title="Gate control"
      subtitle="Verify gate passes, see every truck inside the plant and record exits."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      {loadError && (
        <div className="mb-4">
          <Notice kind="error">The gate data could not be loaded. The page will retry when the connection recovers.</Notice>
        </div>
      )}
      <GuardWorkspace initial={initial} fresh={!loadError} />
    </PageShell>
  );
}
