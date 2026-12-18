"use server";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/booking/service";
import { safeDbMessage } from "@/lib/errors";

export type OperatorActionResult = { ok: boolean; message: string };

// Bay allocation is automatic (on every entry, completed loading, approved exit and bay reactivation),
// so the operator only starts and completes loading. Both RPCs re-check the role and the state.

export async function startLoadingAction(assignmentId: string): Promise<OperatorActionResult> {
  await requireRole("loading_operator");
  if (!isUuid(assignmentId)) return { ok: false, message: "Choose an assignment from the list." };

  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("start_loading", { p_assignment_id: assignmentId });
    if (error) {
      return { ok: false, message: safeDbMessage(error, { fallback: "Unable to start loading. Please try again.", scope: "operator-start" }) };
    }
    return { ok: true, message: "Loading started." };
  } catch (error) {
    console.error("[operator] start loading failed", error);
    return { ok: false, message: "Unable to reach the server. Check the connection and try again." };
  }
}

export async function completeLoadingAction(assignmentId: string): Promise<OperatorActionResult> {
  await requireRole("loading_operator");
  if (!isUuid(assignmentId)) return { ok: false, message: "Choose an assignment from the list." };

  try {
    const supabase = await createClient();
    const { error } = await supabase.rpc("complete_loading", { p_assignment_id: assignmentId });
    if (error) {
      return { ok: false, message: safeDbMessage(error, { fallback: "Unable to complete loading. Please try again.", scope: "operator-complete" }) };
    }
    return { ok: true, message: "Loading completed. The bay was released and the next compatible truck, if any, was assigned." };
  } catch (error) {
    console.error("[operator] complete loading failed", error);
    return { ok: false, message: "Unable to reach the server. Check the connection and try again." };
  }
}
