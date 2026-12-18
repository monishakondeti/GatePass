"use server";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/booking/service";
import { safeDbMessage } from "@/lib/errors";

export type ManagerActionResult = { ok: boolean; message: string };

// Each action re-checks the manager role here; the RPC checks it again in the database.

export async function approveCompanyAction(companyId: string, approve: boolean): Promise<ManagerActionResult> {
  await requireRole("manager");
  if (!isUuid(companyId)) return { ok: false, message: "Choose a company from the list." };
  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("approve_company", { p_company_id: companyId, p_approve: approve });
    if (error) return { ok: false, message: safeDbMessage(error, { fallback: "The company could not be updated.", scope: "manager-approve" }) };
    return { ok: true, message: approve ? "Company approved. It can now register trucks and book slots." : "Approval withdrawn." };
  } catch (error) {
    console.error("[manager] approve company failed", error);
    return { ok: false, message: "Unable to reach the server. Please try again." };
  }
}

export async function authorizeExitAction(gateEntryId: string, reason: string): Promise<ManagerActionResult> {
  await requireRole("manager");
  if (!isUuid(gateEntryId)) return { ok: false, message: "Choose a truck from the list." };
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < 5 || text.length > 500) return { ok: false, message: "Enter a reason between 5 and 500 characters." };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("authorize_exit_without_loading", { p_gate_entry_id: gateEntryId, p_reason: text });
    if (error) return { ok: false, message: safeDbMessage(error, { fallback: "The exit could not be approved.", scope: "manager-exit" }) };
    const row = data?.[0];
    const freed = row?.out_cancelled_assignment_id ? " Its bay assignment was cancelled and the bay released." : "";
    return { ok: true, message: `Exit without loading approved. The guard can now record the exit.${freed}` };
  } catch (error) {
    console.error("[manager] authorize exit failed", error);
    return { ok: false, message: "Unable to reach the server. Please try again." };
  }
}

export async function setBayMaintenanceAction(bayId: string, inMaintenance: boolean, reason: string): Promise<ManagerActionResult> {
  await requireRole("manager");
  if (!isUuid(bayId)) return { ok: false, message: "Choose a bay from the list." };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("set_bay_maintenance", {
      p_bay_id: bayId,
      p_in_maintenance: inMaintenance,
      p_reason: typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 300) : undefined,
    });
    if (error) return { ok: false, message: safeDbMessage(error, { fallback: "The bay could not be updated.", scope: "manager-bay" }) };
    const allocated = Number(data?.[0]?.out_allocated ?? 0);
    if (inMaintenance) return { ok: true, message: "Bay taken out of service." };
    return { ok: true, message: allocated > 0 ? `Bay back in service and assigned to ${allocated} waiting truck.` : "Bay back in service." };
  } catch (error) {
    console.error("[manager] bay maintenance failed", error);
    return { ok: false, message: "Unable to reach the server. Please try again." };
  }
}

export async function rerunAllocationAction(): Promise<ManagerActionResult> {
  await requireRole("manager");
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("allocate_loading_bays");
    if (error) return { ok: false, message: safeDbMessage(error, { fallback: "Allocation could not be run.", scope: "manager-allocate" }) };
    const count = Number(data ?? 0);
    return { ok: true, message: count > 0 ? `${count} waiting truck(s) assigned to a bay.` : "No waiting truck has a free compatible bay." };
  } catch (error) {
    console.error("[manager] allocation failed", error);
    return { ok: false, message: "Unable to reach the server. Please try again." };
  }
}
