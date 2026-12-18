"use server";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/booking/service";
import { safeDbMessage } from "@/lib/errors";
import { EXIT_MESSAGES, SCAN_MESSAGES } from "@/lib/domain/status";

export type ScanResult = {
  ok: boolean;
  result?: string;
  message: string;
  registrationNumber?: string;
  truckType?: string;
  entryTime?: string;
  /** Where the truck goes next, read back from the database after the entry was recorded. */
  nextStep?: { kind: "bay"; bayName: string } | { kind: "queue"; position: number } | { kind: "unknown" };
};

export type ExitResult = { ok: boolean; result?: string; message: string; exitTime?: string };

const MAX_TOKEN_LENGTH = 512;

export async function verifyGatePassAction(rawToken: string): Promise<ScanResult> {
  await requireRole("security_guard");

  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (!token || token.length > MAX_TOKEN_LENGTH) {
    return { ok: false, result: "INVALID", message: "Invalid QR content. Scan a GatePass QR code." };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("scan_gate_pass", { p_token: token });
    if (error) {
      return { ok: false, message: safeDbMessage(error, { fallback: "Gate pass verification failed. Please try again.", scope: "gate-scan" }) };
    }

    const row = data?.[0];
    if (!row) return { ok: false, message: "No verification result was returned. Please scan again." };

    const status = String(row.out_result ?? "").toUpperCase();
    const base = {
      result: status,
      registrationNumber: row.out_registration_number ?? undefined,
      truckType: row.out_truck_type ?? undefined,
      entryTime: row.out_entry_time ?? undefined,
    };

    if (status !== "ENTERED") {
      // TOO_EARLY carries the opening time in the database message, so it is shown as returned.
      const message = status === "TOO_EARLY" ? row.out_message : SCAN_MESSAGES[status] ?? row.out_message;
      return { ok: false, ...base, message: message || "Gate pass rejected." };
    }

    // The entry transaction also ran bay allocation: report where the truck should go.
    let nextStep: ScanResult["nextStep"] = { kind: "unknown" };
    if (row.out_gate_entry_id) {
      const [assignment, queue] = await Promise.all([
        supabase
          .from("truck_assignments")
          .select("status, loading_bays ( bay_name )")
          .eq("gate_entry_id", row.out_gate_entry_id)
          .maybeSingle(),
        supabase.from("v_waiting_queue").select("queue_position").eq("gate_entry_id", row.out_gate_entry_id).maybeSingle(),
      ]);
      const bay = Array.isArray(assignment.data?.loading_bays) ? assignment.data?.loading_bays[0] : assignment.data?.loading_bays;
      if (bay?.bay_name) nextStep = { kind: "bay", bayName: bay.bay_name };
      else if (queue.data?.queue_position) nextStep = { kind: "queue", position: Number(queue.data.queue_position) };
    }

    return { ok: true, ...base, message: SCAN_MESSAGES.ENTERED, nextStep };
  } catch (error) {
    console.error("[gate-scan] verification failed", error);
    return { ok: false, message: "Unable to reach the gate-pass service. Check the connection and scan again." };
  }
}

export async function recordTruckExitAction(gateEntryId: string): Promise<ExitResult> {
  await requireRole("security_guard");

  if (!isUuid(gateEntryId)) return { ok: false, message: "Choose a truck from the list." };

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("record_truck_exit", { p_gate_entry_id: gateEntryId });
    if (error) {
      return { ok: false, message: safeDbMessage(error, { fallback: "Unable to record the exit. Please try again.", scope: "gate-exit" }) };
    }
    const row = data?.[0];
    if (!row) return { ok: false, message: "No exit result was returned. Please try again." };

    const status = String(row.out_result ?? "").toUpperCase();
    if (status === "EXITED") {
      return { ok: true, result: status, message: row.out_message || EXIT_MESSAGES.EXITED, exitTime: row.out_exit_time ?? undefined };
    }
    return { ok: false, result: status, message: EXIT_MESSAGES[status] ?? row.out_message ?? "Exit was refused." };
  } catch (error) {
    console.error("[gate-exit] failed", error);
    return { ok: false, message: "Unable to reach the gate service. Check the connection and try again." };
  }
}
