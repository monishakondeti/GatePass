"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { validateSlot } from "@/lib/booking/slots";
import {
  cancelBookingById,
  createBookingWithPass,
  reissueGatePassForBooking,
} from "@/lib/booking/service";
import type {
  BookingActionState,
  ReissueActionResult,
  SimpleActionResult,
} from "@/lib/booking/types";

// Every action re-checks login and role on the server. requireRole() redirects (it throws) when the
// user is signed out or has another role, so it is called OUTSIDE any try/catch.

function refreshCompanyPages() {
  revalidatePath("/company/bookings");
  revalidatePath("/company/dashboard");
}

/** The single place where bookings are created. */
export async function createBookingAction(
  _previousState: BookingActionState,
  input: unknown,
): Promise<BookingActionState> {
  await requireRole("transport_company");

  const data = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const truckId = typeof data.truckId === "string" ? data.truckId : "";
  const slot = validateSlot(data.date, data.hour, new Date());
  if (!slot.ok) return { error: slot.message };

  try {
    const supabase = await createClient();
    const result = await createBookingWithPass(supabase, { truckId, slotIso: slot.iso });
    if (!result.ok) return { error: result.message };

    refreshCompanyPages();
    return { success: result.data };
  } catch (error) {
    console.error("[booking] createBookingAction failed", error);
    return { error: "Something went wrong while creating the booking. Please try again." };
  }
}

export async function cancelBookingAction(bookingId: string): Promise<SimpleActionResult> {
  await requireRole("transport_company");

  try {
    const supabase = await createClient();
    const result = await cancelBookingById(supabase, bookingId);
    if (!result.ok) return { error: result.message };

    refreshCompanyPages();
    return { success: "Booking cancelled." };
  } catch (error) {
    console.error("[booking] cancelBookingAction failed", error);
    return { error: "Something went wrong while cancelling. Please try again." };
  }
}

export async function reissueGatePassAction(bookingId: string): Promise<ReissueActionResult> {
  await requireRole("transport_company");

  try {
    const supabase = await createClient();
    const result = await reissueGatePassForBooking(supabase, bookingId);
    if (!result.ok) return { error: result.message };

    refreshCompanyPages();
    return { success: result.data };
  } catch (error) {
    console.error("[booking] reissueGatePassAction failed", error);
    return { error: "Something went wrong while reissuing the gate pass. Please try again." };
  }
}
