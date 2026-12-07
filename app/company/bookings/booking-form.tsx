
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

type Truck = {
  id: string;
  registration_number: string;
  truck_type: string;
};

type BookingResult = {
  out_booking_id: string;
  out_gate_pass_id: string;
  out_token: string;
  out_expires_at: string;
};

export default function BookingForm({ trucks }: { trucks: Truck[] }) {
  const router = useRouter();

  const [truckId, setTruckId] = useState("");
  const [slot, setSlot] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [token, setToken] = useState("");
  const [expiresAt, setExpiresAt] = useState("");

  async function handleBooking(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setMessage("");
    setToken("");
    setExpiresAt("");

    if (!truckId || !slot) {
      setMessage("Please select a truck and booking slot.");
      return;
    }

    // Interpret the selected date and time as Indian Standard Time.
    const slotDate = new Date(`${slot}:00+05:30`);

    if (Number.isNaN(slotDate.getTime())) {
      setMessage("Please select a valid booking slot.");
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();

      const { data, error } = await supabase.rpc(
        "create_booking_with_pass",
        {
          p_truck_id: truckId,
          p_slot: slotDate.toISOString(),
        }
      );

      if (error) {
        throw new Error(error.message);
      }

      const result = (Array.isArray(data) ? data[0] : data) as
        | BookingResult
        | null;

      if (!result?.out_token) {
        throw new Error("Booking was created, but no gate-pass token was returned. Check your booking history.");
      }

      setToken(result.out_token);
      setExpiresAt(result.out_expires_at);
      setMessage("Booking created successfully!");

      setTruckId("");
      setSlot("");

      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to create booking."
      );
    } finally {
      setLoading(false);
    }
  }

  const now = new Date();
  const minSlot = new Date(
    now.getTime() + 5 * 60 * 1000
  );

  const maxSlot = new Date(
    now.getTime() + 14 * 24 * 60 * 60 * 1000
  );

  function toISTInputValue(date: Date) {
    const ist = new Date(date.getTime() + 330 * 60 * 1000);
    return ist.toISOString().slice(0, 16);
  }

  return (
    <section className="mt-8 rounded-xl bg-white p-6 shadow">
      <h2 className="mb-6 text-xl font-semibold">
        Create New Booking
      </h2>

      <form onSubmit={handleBooking} className="space-y-5">
        <div>
          <label className="mb-2 block text-sm font-medium">
            Select Truck
          </label>

          <select
            value={truckId}
            onChange={(e) => setTruckId(e.target.value)}
            required
            className="w-full rounded-lg border border-gray-300 p-3"
          >
            <option value="">Choose your truck</option>

            {trucks.map((truck) => (
              <option key={truck.id} value={truck.id}>
                {truck.registration_number} - {truck.truck_type}
              </option>
            ))}
          </select>

          {trucks.length === 0 && (
            <p className="mt-2 text-sm text-red-600">
              No trucks found. Register a truck before booking.
            </p>
          )}
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium">
            Booking Slot (Indian Standard Time)
          </label>

          <input
            type="datetime-local"
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
            min={toISTInputValue(minSlot)}
            max={toISTInputValue(maxSlot)}
            step={3600}
            required
            className="w-full rounded-lg border border-gray-300 p-3"
          />

          <p className="mt-2 text-xs text-gray-500">
            Select an exact hourly slot within the next 14 days.
          </p>
        </div>

        <button
          type="submit"
          disabled={loading || trucks.length === 0}
          className="w-full rounded-lg bg-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Booking..." : "Book Slot"}
        </button>
      </form>

      {message && (
        <div className="mt-5 rounded-lg border p-4">
          <p className="font-medium">{message}</p>

          {token && (
            <div className="mt-4">
              <p className="text-sm font-semibold">
                Your Digital Gate Pass Token
              </p>

              <p className="mt-2 break-all rounded-lg bg-gray-100 p-3 font-mono text-sm">
                {token}
              </p>

              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(token);
                }}
                className="mt-3 rounded-lg bg-gray-800 px-4 py-2 text-sm text-white"
              >
                Copy Gate Pass Token
              </button>

              <p className="mt-3 text-sm text-gray-600">
                Expires:{" "}
                {new Date(expiresAt).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}
              </p>

              <p className="mt-2 text-xs text-gray-500">
                Save this token. It is needed at the security gate.
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
