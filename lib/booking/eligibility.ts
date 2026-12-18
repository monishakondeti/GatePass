// Mirrors the backend rules so the interface only offers actions that can succeed.
// cancel_booking and reissue_gate_pass re-check everything; these helpers are for the UI only.

export type { BookingStatus, PassStatus as GatePassStatus } from "@/lib/domain/status";

/** A booking can be cancelled while it is BOOKED and its pass has not been used at the gate. */
export function canCancelBooking(bookingStatus: string, passStatus: string | null): boolean {
  return bookingStatus === "BOOKED" && passStatus !== null && passStatus !== "USED";
}

/** A pass can be reissued while the booking is BOOKED and the pass is ACTIVE and not expired. */
export function canReissuePass(
  bookingStatus: string,
  passStatus: string | null,
  passExpiresAt: string | null,
  nowMs: number,
): boolean {
  if (bookingStatus !== "BOOKED" || passStatus !== "ACTIVE" || !passExpiresAt) return false;
  const expires = new Date(passExpiresAt).getTime();
  return !Number.isNaN(expires) && expires > nowMs;
}
