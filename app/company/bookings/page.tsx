
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import BookingForm from "./booking-form";

export const instant = false;

export default async function BookingsPage() {
  const { user } = await requireRole("transport_company");
  const supabase = await createClient();

  const { data: trucks, error: truckError } = await supabase
    .from("trucks")
    .select("id, registration_number, truck_type")
    .eq("transport_company_id", user.id)
    .order("registration_number");

  const { data: bookings, error: bookingError } = await supabase
    .from("bookings")
    .select(`
      id,
      booked_slot,
      status,
      truck_id,
      trucks (
        registration_number,
        truck_type
      )
    `)
    .order("booked_slot", { ascending: false });

  return (
    <main className="min-h-screen bg-gray-50 p-8 text-gray-900">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-bold">
          My Bookings
        </h1>

        <p className="mt-2 text-gray-600">
          Create and manage your truck slot bookings.
        </p>

        {truckError && (
          <p className="mt-4 text-red-600">
            Unable to load trucks: {truckError.message}
          </p>
        )}

        <BookingForm trucks={trucks ?? []} />

        <section className="mt-8 rounded-xl bg-white p-6 shadow">
          <h2 className="mb-4 text-xl font-semibold">
            My Booking History
          </h2>

          {bookingError ? (
            <p className="text-red-600">
              {bookingError.message}
            </p>
          ) : bookings && bookings.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-gray-600">
                    <th className="p-3">Truck</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Booked Slot (IST)</th>
                    <th className="p-3">Status</th>
                  </tr>
                </thead>

                <tbody>
                  {bookings.map((booking) => {
                    const truck = booking.trucks as unknown as {
                      registration_number: string;
                      truck_type: string;
                    } | null;

                    return (
                      <tr key={booking.id} className="border-b">
                        <td className="p-3">
                          {truck?.registration_number ?? "Unknown"}
                        </td>

                        <td className="p-3">
                          {truck?.truck_type ?? "Unknown"}
                        </td>

                        <td className="p-3">
                          {new Date(
                            booking.booked_slot
                          ).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                          })}
                        </td>

                        <td className="p-3">
                          {booking.status}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-gray-500">
              No bookings found.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
