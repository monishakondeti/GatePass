"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { createBookingAction } from "./actions";
import { TokenPanel } from "./token-panel";
import { hourLabel, type SlotDay } from "@/lib/booking/slots";
import type { BookingActionState } from "@/lib/booking/types";

export type TruckOption = {
  id: string;
  registration_number: string;
  truck_type: string;
};

type Payload = { truckId: string; date: string; hour: number };

const initialState: BookingActionState = {};

const fieldClass =
  "w-full rounded-lg border border-gray-300 bg-white p-3 text-gray-900 disabled:cursor-not-allowed disabled:bg-gray-100";

export default function BookingForm({
  trucks,
  days,
}: {
  trucks: TruckOption[];
  days: SlotDay[];
}) {
  const [state, formAction, isPending] = useActionState(createBookingAction, initialState);
  const [hiddenBookingId, setHiddenBookingId] = useState<string | null>(null);

  const success =
    state.success && state.success.bookingId !== hiddenBookingId ? state.success : null;

  function submit(payload: Payload) {
    startTransition(() => {
      formAction(payload);
    });
  }

  return (
    <section className="mt-8 rounded-xl bg-white p-6 shadow">
      <h2 className="text-xl font-semibold">Create New Booking</h2>
      <p className="mt-1 text-sm text-gray-600">
        Slots are one hour long, in Indian Standard Time (IST), up to 14 days ahead. Slot capacity is
        checked when you submit.
      </p>

      {trucks.length === 0 ? (
        <p className="mt-5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          You have no registered trucks yet.{" "}
          <Link href="/company/trucks" className="font-semibold underline">
            Register a truck
          </Link>{" "}
          before booking a slot.
        </p>
      ) : days.length === 0 ? (
        <p className="mt-5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          No bookable slots are available right now.
        </p>
      ) : (
        <BookingFields
          // A new key after a successful booking clears the form for the next one.
          key={state.success?.bookingId ?? "new"}
          trucks={trucks}
          days={days}
          isPending={isPending}
          error={state.error}
          onSubmit={submit}
        />
      )}

      {success && (
        <div className="mt-5">
          <TokenPanel
            title="Booking created successfully"
            token={success.token}
            expiresAt={success.expiresAt}
            onDismiss={() => setHiddenBookingId(success.bookingId)}
          />
        </div>
      )}
    </section>
  );
}

function BookingFields({
  trucks,
  days,
  isPending,
  error,
  onSubmit,
}: {
  trucks: TruckOption[];
  days: SlotDay[];
  isPending: boolean;
  error?: string;
  onSubmit: (payload: Payload) => void;
}) {
  const [truckId, setTruckId] = useState("");
  const [date, setDate] = useState("");
  const [hour, setHour] = useState("");
  const [localError, setLocalError] = useState("");

  const hours = days.find((day) => day.date === date)?.hours ?? [];
  const selectedDay = days.find((day) => day.date === date);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;

    if (!truckId || !date || hour === "") {
      setLocalError("Please select a truck, a date and an hour.");
      return;
    }
    setLocalError("");
    onSubmit({ truckId, date, hour: Number(hour) });
  }

  const shownError = localError || error;

  return (
    <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
      <div>
        <label htmlFor="truck" className="mb-2 block text-sm font-medium">
          Truck
        </label>
        <select
          id="truck"
          value={truckId}
          onChange={(e) => setTruckId(e.target.value)}
          disabled={isPending}
          className={fieldClass}
        >
          <option value="">Choose your truck</option>
          {trucks.map((truck) => (
            <option key={truck.id} value={truck.id}>
              {truck.registration_number} - {truck.truck_type}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="slot-date" className="mb-2 block text-sm font-medium">
            Date (IST)
          </label>
          <select
            id="slot-date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setHour("");
            }}
            disabled={isPending}
            className={fieldClass}
          >
            <option value="">Choose a date</option>
            {days.map((day) => (
              <option key={day.date} value={day.date}>
                {day.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="slot-hour" className="mb-2 block text-sm font-medium">
            Hour (IST)
          </label>
          <select
            id="slot-hour"
            value={hour}
            onChange={(e) => setHour(e.target.value)}
            disabled={isPending || !date}
            className={fieldClass}
          >
            <option value="">{date ? "Choose an hour" : "Choose a date first"}</option>
            {hours.map((h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {selectedDay && hour !== "" && (
        <p className="text-sm text-gray-700">
          Selected slot: <strong>{selectedDay.label}</strong>, <strong>{hourLabel(Number(hour))}</strong> IST
        </p>
      )}

      {shownError && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {shownError}
        </p>
      )}

      <button
        type="submit"
        disabled={isPending}
        aria-busy={isPending}
        className="w-full rounded-lg bg-blue-600 px-5 py-3 font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isPending ? "Booking..." : "Book Slot"}
      </button>
    </form>
  );
}
