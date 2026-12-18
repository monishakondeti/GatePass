// Display rules shared by server and client. The database decides; these only describe its answers.

export type BookingStatus = "BOOKED" | "CANCELLED" | "COMPLETED" | "NO_SHOW";
export type PassStatus = "ACTIVE" | "USED" | "EXPIRED" | "CANCELLED";
export type InsideStage = "WAITING" | "ASSIGNED" | "LOADING" | "READY_TO_EXIT" | "EXIT_APPROVED";

/** A pass the database still calls ACTIVE is shown as EXPIRED once its expiry time has passed
 * (the hourly no-show job then records it). */
export function displayPassStatus(status: string | null, expiresAt: string | null, nowMs: number): string | null {
  if (status !== "ACTIVE" || !expiresAt) return status;
  const expiry = new Date(expiresAt).getTime();
  return !Number.isNaN(expiry) && expiry <= nowMs ? "EXPIRED" : status;
}

export const STATUS_LABELS: Record<string, string> = {
  BOOKED: "Booked",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
  NO_SHOW: "No-show",
  ACTIVE: "Active",
  USED: "Used",
  EXPIRED: "Expired",
  AVAILABLE: "Available",
  OCCUPIED: "Occupied",
  MAINTENANCE: "Maintenance",
  ASSIGNED: "Assigned",
  LOADING: "Loading",
  WAITING: "Waiting for bay",
  READY_TO_EXIT: "Ready to exit",
  EXIT_APPROVED: "Exit approved (no loading)",
};

export function statusLabel(status: string | null | undefined): string {
  if (!status) return "-";
  return STATUS_LABELS[status] ?? status;
}

/** Gate-scan results as returned by scan_gate_pass. */
export const SCAN_MESSAGES: Record<string, string> = {
  ENTERED: "Entry recorded.",
  INVALID: "Invalid gate pass. This QR code is not recognised.",
  EXPIRED: "This gate pass has expired.",
  CANCELLED: "This gate pass has been cancelled.",
  USED: "This gate pass has already been used.",
  ALREADY_INSIDE: "This truck is already inside the plant.",
  BOOKING_INVALID: "The booking for this pass is no longer valid.",
  TRUCK_INVALID: "The truck for this pass could not be found.",
};

/** Exit results as returned by record_truck_exit. */
export const EXIT_MESSAGES: Record<string, string> = {
  EXITED: "Exit recorded.",
  ALREADY_EXITED: "This truck has already exited.",
  INVALID_STATUS: "This truck is not currently inside the plant.",
  LOADING_NOT_COMPLETE: "Loading is not complete. The truck cannot leave yet.",
  EXIT_NOT_APPROVED: "Loading has not been completed. A manager must approve an exit without loading.",
};

/** Mirrors v_inside_trucks.can_exit and record_truck_exit; used only to label rows. */
export function canExit(assignmentStatus: string | null, exitApprovedAt: string | null): boolean {
  if (assignmentStatus === "COMPLETED") return true;
  return exitApprovedAt !== null && (assignmentStatus === null || assignmentStatus === "CANCELLED");
}

/** A manager may approve an exit without loading for these stages only (authorize_exit_without_loading). */
export function canApproveExitWithoutLoading(stage: string | null, exitApprovedAt: string | null): boolean {
  return exitApprovedAt === null && (stage === "WAITING" || stage === "ASSIGNED");
}
