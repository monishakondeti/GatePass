"use server";

import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/booking/service";
import { safeDbMessage } from "@/lib/errors";

export type TruckFormState = { error?: string; success?: string };

const TRUCK_TYPES = ["FLATBED", "TRAILER", "TIPPER"] as const;
const PHONE_RE = /^[6-9][0-9]{9}$/;
const REG_RE = /^[A-Z0-9]{4,20}$/;

const NOT_APPROVED = "Your company account is awaiting manager approval. You can register trucks once it is approved.";

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function normaliseRegistration(value: string) {
  return value.toUpperCase().replace(/[\s-]+/g, "");
}

function refresh() {
  revalidatePath("/company/trucks");
  revalidatePath("/company/dashboard");
  revalidatePath("/company/bookings");
}

export async function registerTruckAction(_prev: TruckFormState, formData: FormData): Promise<TruckFormState> {
  const { user, profile } = await requireRole("transport_company");
  if (!profile.approved_at) return { error: NOT_APPROVED };

  const registration_number = normaliseRegistration(text(formData, "registration_number"));
  const truck_type = text(formData, "truck_type");
  const driver_name = text(formData, "driver_name");
  const driver_phone = text(formData, "driver_phone");

  if (!registration_number || !driver_name || !driver_phone) return { error: "Please fill in all required fields." };
  if (!REG_RE.test(registration_number)) return { error: "Enter the registration number using letters and digits only, e.g. AP31AB1234." };
  if (!(TRUCK_TYPES as readonly string[]).includes(truck_type)) return { error: "Please select a valid truck type." };
  if (driver_name.length > 100) return { error: "Driver name is too long." };
  if (!PHONE_RE.test(driver_phone)) return { error: "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8 or 9." };

  try {
    const supabase = await createClient();
    const { error } = await supabase.from("trucks").insert({
      registration_number,
      truck_type,
      driver_name,
      driver_phone,
      transport_company_id: user.id,
    });
    if (error) {
      return {
        error: safeDbMessage(error, {
          fallback: "Unable to register the truck. Please try again.",
          scope: "truck-register",
          byCode: {
            "23505": "This registration number is already registered.",
            // The insert policy requires an approved company; the only other cause is a stale session.
            "42501": NOT_APPROVED,
          },
        }),
      };
    }
    refresh();
    return { success: `Truck ${registration_number} registered.` };
  } catch (error) {
    console.error("[truck-register] failed", error);
    return { error: "Unable to reach the server. Please try again." };
  }
}

/**
 * Edits a truck. Driver name and phone can always change. Registration and type are locked by a database
 * trigger while the truck has an open booking or is inside the plant (decision D7); the message it raises
 * is shown as-is. A legacy phone number that predates the 10-digit rule is kept unless it is changed.
 */
export async function updateTruckAction(_prev: TruckFormState, formData: FormData): Promise<TruckFormState> {
  await requireRole("transport_company");

  const id = text(formData, "id");
  if (!isUuid(id)) return { error: "Choose a truck from the list." };

  const registration_number = normaliseRegistration(text(formData, "registration_number"));
  const truck_type = text(formData, "truck_type");
  const driver_name = text(formData, "driver_name");
  const driver_phone = text(formData, "driver_phone");

  if (!registration_number || !driver_name || !driver_phone) return { error: "Please fill in all required fields." };
  if (!REG_RE.test(registration_number)) return { error: "Enter the registration number using letters and digits only." };
  if (!(TRUCK_TYPES as readonly string[]).includes(truck_type)) return { error: "Please select a valid truck type." };
  if (driver_name.length > 100) return { error: "Driver name is too long." };

  try {
    const supabase = await createClient();
    const { data: current, error: readError } = await supabase
      .from("trucks")
      .select("id, registration_number, truck_type, driver_name, driver_phone")
      .eq("id", id)
      .maybeSingle();
    if (readError) return { error: safeDbMessage(readError, { fallback: "Unable to load the truck.", scope: "truck-update" }) };
    if (!current) return { error: "Truck not found." };

    if (driver_phone !== current.driver_phone && !PHONE_RE.test(driver_phone)) {
      return { error: "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8 or 9." };
    }

    const changes: { registration_number?: string; truck_type?: string; driver_name?: string; driver_phone?: string } = {};
    if (registration_number !== current.registration_number) changes.registration_number = registration_number;
    if (truck_type !== current.truck_type) changes.truck_type = truck_type;
    if (driver_name !== current.driver_name) changes.driver_name = driver_name;
    if (driver_phone !== current.driver_phone) changes.driver_phone = driver_phone;
    if (Object.keys(changes).length === 0) return { success: "No changes to save." };

    const { data, error } = await supabase.from("trucks").update(changes).eq("id", id).select("id");
    if (error) {
      return {
        error: safeDbMessage(error, {
          fallback: "Unable to save the truck. Please try again.",
          scope: "truck-update",
          byCode: { "23505": "This registration number is already registered." },
        }),
      };
    }
    if (!data || data.length === 0) return { error: "You can only edit your own trucks." };
    refresh();
    return { success: "Truck details saved." };
  } catch (error) {
    console.error("[truck-update] failed", error);
    return { error: "Unable to reach the server. Please try again." };
  }
}
