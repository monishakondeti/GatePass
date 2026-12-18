import type { GatePassClient } from "@/lib/supabase/types";
import type { IssuedPass } from "@/lib/booking/types";
import { safeDbMessage, type DbError } from "@/lib/errors";

// The only place that calls the booking RPCs. Server actions call these after re-checking
// authentication and the transport_company role; the database functions check again.

export type ServiceResult<T> = { ok: true; data: T } | { ok: false; message: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Kept for existing callers: maps a database error to a message that is safe to show. */
export function friendlyRpcError(error: NonNullable<DbError>, fallback: string): string {
  return safeDbMessage(error, {
    fallback,
    scope: "booking",
    byCode: { "23505": "This truck already has a booking for that slot." },
  });
}

export async function createBookingWithPass(
  supabase: GatePassClient,
  input: { truckId: string; slotIso: string },
): Promise<ServiceResult<IssuedPass & { bookingId: string }>> {
  if (!isUuid(input.truckId)) return { ok: false, message: "Please select one of your trucks." };

  const { data, error } = await supabase.rpc("create_booking_with_pass", {
    p_truck_id: input.truckId,
    p_slot: input.slotIso,
  });
  if (error) {
    return { ok: false, message: friendlyRpcError(error, "The booking could not be created. Please try again.") };
  }

  const row = data?.[0];
  if (!row?.out_booking_id || !row.out_gate_pass_id || !row.out_token || !row.out_expires_at) {
    return {
      ok: false,
      message: "The booking may have been created, but no gate pass was returned. Check your booking history.",
    };
  }
  return {
    ok: true,
    data: {
      bookingId: row.out_booking_id,
      gatePassId: row.out_gate_pass_id,
      token: row.out_token,
      expiresAt: row.out_expires_at,
    },
  };
}

export async function cancelBookingById(supabase: GatePassClient, bookingId: string): Promise<ServiceResult<null>> {
  if (!isUuid(bookingId)) return { ok: false, message: "Invalid booking." };

  const { error } = await supabase.rpc("cancel_booking", { p_booking_id: bookingId });
  if (error) {
    return { ok: false, message: friendlyRpcError(error, "The booking could not be cancelled. Please try again.") };
  }
  return { ok: true, data: null };
}

export async function reissueGatePassForBooking(
  supabase: GatePassClient,
  bookingId: string,
): Promise<ServiceResult<IssuedPass>> {
  if (!isUuid(bookingId)) return { ok: false, message: "Invalid booking." };

  const { data, error } = await supabase.rpc("reissue_gate_pass", { p_booking_id: bookingId });
  if (error) {
    return { ok: false, message: friendlyRpcError(error, "The gate pass could not be reissued. Please try again.") };
  }

  const row = data?.[0];
  if (!row?.out_gate_pass_id || !row.out_token || !row.out_expires_at) {
    return { ok: false, message: "No new gate pass was returned. Please try again." };
  }
  return { ok: true, data: { gatePassId: row.out_gate_pass_id, token: row.out_token, expiresAt: row.out_expires_at } };
}
