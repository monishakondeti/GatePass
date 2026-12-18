"use client";

import { useNow } from "@/lib/use-now";
import { useCallback, useEffect, useRef, useState } from "react";
import { LiveStatus } from "@/components/live-status";
import { StatusPill } from "@/components/page-shell";
import { useLiveData } from "@/lib/realtime/use-live-data";
import { BOOKINGS_PAGE_SIZE, fetchCompanyBookings, type CompanyBookingsPage } from "@/lib/queries/company";
import type { GatePassClient } from "@/lib/supabase/types";
import { canCancelBooking, canReissuePass } from "@/lib/booking/eligibility";
import { displayPassStatus } from "@/lib/domain/status";
import { formatIstDateTime } from "@/lib/time";
import { BookingActions } from "./booking-actions";

export function BookingsList({ initial, fresh = true }: { initial: CompanyBookingsPage; fresh?: boolean }) {
  const [limit, setLimit] = useState(BOOKINGS_PAGE_SIZE);
  const fetcher = useCallback((supabase: GatePassClient) => fetchCompanyBookings(supabase, limit), [limit]);
  const live = useLiveData<CompanyBookingsPage>({
    name: "company-bookings",
    tables: ["bookings", "gate_passes", "gate_entries"],
    fetcher,
    initial,
    initialIsFresh: fresh,
    errorMessage: "Could not refresh your bookings. The list may be out of date.",
  });

  // Re-read the larger window after "Load more"; the hook keeps the latest fetcher.
  const firstRender = useRef(true);
  const { refresh } = live;
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void refresh();
  }, [limit, refresh]);

  const now = useNow();
  const { rows, hasMore } = live.data;

  return (
    <section aria-labelledby="history-heading" className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 id="history-heading" className="text-lg font-semibold">
          Your bookings
        </h2>
        <LiveStatus state={live.state} updatedAt={live.updatedAt} refreshing={live.refreshing} error={live.error} onRefresh={() => void live.refresh()} />
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-slate-500">No bookings yet.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {rows.map((b) => {
            const passStatus = b.pass?.status ?? null;
            const shownPass = displayPassStatus(passStatus, b.pass?.expires_at ?? null, now);
            return (
              <li key={b.id} className="rounded-lg border border-slate-200 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-lg font-semibold">{b.truck?.registration_number ?? "Unknown truck"}</p>
                    <p className="text-sm text-slate-600">{b.truck?.truck_type ?? "-"}</p>
                  </div>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <div>
                      <p className="text-xs uppercase tracking-wide text-slate-500">Booking</p>
                      <StatusPill status={b.status} />
                    </div>
                    <div>
                      <p className="text-xs uppercase tracking-wide text-slate-500">Gate pass</p>
                      {shownPass ? <StatusPill status={shownPass} /> : <span className="text-slate-500">-</span>}
                    </div>
                  </div>
                </div>
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Slot</dt>
                    <dd>{formatIstDateTime(b.booked_slot)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Pass expires</dt>
                    <dd>{formatIstDateTime(b.pass?.expires_at)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Booked on</dt>
                    <dd>{formatIstDateTime(b.created_at)}</dd>
                  </div>
                </dl>
                <BookingActions
                  bookingId={b.id}
                  canCancel={canCancelBooking(b.status, passStatus)}
                  canReissue={canReissuePass(b.status, passStatus, b.pass?.expires_at ?? null, now)}
                />
              </li>
            );
          })}
        </ul>
      )}

      {hasMore && (
        <button
          type="button"
          onClick={() => setLimit((n) => n + BOOKINGS_PAGE_SIZE)}
          disabled={live.refreshing}
          className="mt-4 rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50 disabled:opacity-50"
        >
          {live.refreshing ? "Loading…" : "Load older bookings"}
        </button>
      )}
    </section>
  );
}
