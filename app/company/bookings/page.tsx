import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getSlotDays } from "@/lib/booking/slots";
import { BOOKINGS_PAGE_SIZE, fetchCompanyBookings, type CompanyBookingsPage } from "@/lib/queries/company";
import { PageShell, Notice } from "@/components/page-shell";
import BookingForm from "./booking-form";
import { BookingsList } from "./bookings-list";

export const instant = false;

export default async function BookingsPage() {
  const { user, profile } = await requireRole("transport_company");
  const supabase = await createClient();
  const approved = !!profile.approved_at;

  const trucksPromise = supabase
    .from("trucks")
    .select("id, registration_number, truck_type")
    .eq("transport_company_id", user.id)
    .order("registration_number");

  let bookings: CompanyBookingsPage = { rows: [], hasMore: false };
  let bookingsError = false;
  try {
    bookings = await fetchCompanyBookings(supabase, BOOKINGS_PAGE_SIZE);
  } catch (error) {
    console.error("[company-bookings] load failed", error);
    bookingsError = true;
  }
  const trucksRes = await trucksPromise;
  if (trucksRes.error) console.error("[company-bookings] trucks load failed", trucksRes.error.code, trucksRes.error.message);

  return (
    <PageShell
      role="transport_company"
      current="/company/bookings"
      title="Bookings"
      subtitle="Book an arrival slot, receive the gate pass, and manage upcoming bookings."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      {!approved ? (
        <Notice kind="warning">
          Your company account is awaiting manager approval. You can book slots once it is approved.
        </Notice>
      ) : trucksRes.error ? (
        <Notice kind="error">Unable to load your trucks. Refresh the page to try again.</Notice>
      ) : (
        <BookingForm trucks={trucksRes.data ?? []} days={getSlotDays(new Date())} />
      )}
      <p className="mt-3 text-xs text-slate-500">
        The gate accepts a pass from 60 minutes before the booked slot until 4 hours after it. Unused bookings are marked as no-shows after that.{" "}
        <Link href="/company/trucks" className="text-blue-700 underline-offset-2 hover:underline">
          Manage trucks
        </Link>
      </p>
      {bookingsError && (
        <div className="mt-4">
          <Notice kind="error">Unable to load your bookings. They will load when the connection recovers.</Notice>
        </div>
      )}
      <BookingsList initial={bookings} fresh={!bookingsError} />
    </PageShell>
  );
}
