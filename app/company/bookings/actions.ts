
"use server";

import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export type BookingActionState = {
  error?: string;
  success?: {
    bookingId: string;
    token: string;
    expiresAt: string;
  };
};

export async function createBookingAction(
  _previousState: BookingActionState,
  formData: FormData
): Promise<BookingActionState> {
  try {
    await requireRole("transport_company");

    const supabase = await createClient();

    const truckId = String(formData.get("truck_id") || "").trim();
    const slot = String(formData.get("booked_slot") || "").trim();

    if (!truckId || !slot) {
      return { error: "Please select a truck and booking slot." };
    }

    // Accept only an exact hourly slot entered as local IST time.
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(slot)) {
      return { error: "Please select a slot starting on the hour." };
    }

    // Explicitly send the selected time as Indian Standard Time.
    const slotWithIST = `${slot}:00+05:30`;

    const { data, error } = await supabase.rpc(
      "create_booking_with_pass",
      {
        p_truck_id: truckId,
        p_slot: slotWithIST,
      }
    );

    if (error) {
      return { error: error.message };
    }

    const result = data?.[0];

    if (!result) {
      return { error: "Booking was not created. Please try again." };
    }

    revalidatePath("/company/bookings");
    revalidatePath("/company/dashboard");

    return {
      success: {
        bookingId: result.out_booking_id,
        token: result.out_token,
        expiresAt: result.out_expires_at,
      },
    };
  } catch (error) {
    return {
      error:
        error instanceof Error
          ? error.message
          : "Something went wrong while creating the booking.",
    };
  }
}
