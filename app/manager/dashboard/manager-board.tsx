"use client";

import { useNow } from "@/lib/use-now";
import { useState, useTransition } from "react";
import { LiveStatus } from "@/components/live-status";
import { Notice, StatusPill } from "@/components/page-shell";
import { useLiveData } from "@/lib/realtime/use-live-data";
import { fetchManagerOverview, type Bay, type InsideTruck, type ManagerOverview } from "@/lib/queries/operations";
import { formatDuration, formatIstDateTime, formatIstTime } from "@/lib/time";
import { canApproveExitWithoutLoading } from "@/lib/domain/status";
import { approveCompanyAction, authorizeExitAction, rerunAllocationAction, setBayMaintenanceAction } from "./actions";

type Flash = { ok: boolean; text: string } | null;

const EVENT_LABELS: Record<string, string> = {
  BOOKING_CREATED: "Booking created",
  BOOKING_CANCELLED: "Booking cancelled",
  BOOKING_NO_SHOW: "Marked no-show",
  PASS_REISSUED: "Gate pass reissued",
  PASS_SCANNED: "Gate pass scanned",
  ENTRY_RECORDED: "Entry recorded",
  BAY_ASSIGNED: "Bay assigned",
  ASSIGNMENT_CANCELLED: "Assignment cancelled",
  LOADING_STARTED: "Loading started",
  LOADING_COMPLETED: "Loading completed",
  EXIT_RECORDED: "Exit recorded",
  EXIT_REJECTED: "Exit refused",
  EXIT_EXCEPTION_APPROVED: "Exit without loading approved",
  BAY_STATUS_CHANGED: "Bay status changed",
  COMPANY_APPROVED: "Company approved",
  COMPANY_APPROVAL_REVOKED: "Company approval withdrawn",
};

export function ManagerBoard({ initial, fresh = true }: { initial: ManagerOverview; fresh?: boolean }) {
  const live = useLiveData<ManagerOverview>({
    name: "manager",
    tables: ["gate_entries", "truck_assignments", "loading_bays", "bookings", "trucks", "profiles", "operational_events"],
    fetcher: fetchManagerOverview,
    initial,
    initialIsFresh: fresh,
    errorMessage: "Could not refresh the overview. Figures may be out of date.",
  });
  const [flash, setFlash] = useState<Flash>(null);
  const [allocating, startAllocate] = useTransition();
  const { stats, bays, inside, pendingCompanies, events } = live.data;
  const now = useNow();

  const report = (ok: boolean, text: string) => {
    setFlash({ ok, text });
    void live.refresh();
  };

  const tiles: Array<[string, number | string]> = [
    ["Inside the plant", stats.trucks_inside],
    ["Waiting for a bay", stats.trucks_waiting],
    ["Assigned", stats.trucks_assigned],
    ["Loading", stats.trucks_loading],
    ["Ready to exit", stats.trucks_ready_to_exit],
    ["Entries today", stats.entries_today],
    ["Exits today", stats.exits_today],
    ["Bookings today", stats.bookings_today],
    ["Upcoming bookings", stats.bookings_upcoming],
    ["No-shows today", stats.no_shows_today],
    ["Bays free / busy / out", `${stats.bays_available} / ${stats.bays_occupied} / ${stats.bays_maintenance}`],
    ["Avg wait for a bay today", stats.avg_wait_minutes_today === null ? "-" : `${Math.round(stats.avg_wait_minutes_today)} min`],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={allocating}
          onClick={() =>
            startAllocate(async () => {
              const r = await rerunAllocationAction();
              report(r.ok, r.message);
            })
          }
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
          title="Allocation runs automatically. Use this only if a waiting truck seems stuck."
        >
          {allocating ? "Running…" : "Re-run bay allocation"}
        </button>
        <LiveStatus state={live.state} updatedAt={live.updatedAt} refreshing={live.refreshing} error={live.error} onRefresh={() => void live.refresh()} />
      </div>
      {flash && <Notice kind={flash.ok ? "success" : "error"}>{flash.text}</Notice>}

      <section aria-label="Key figures" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </section>

      {pendingCompanies.length > 0 && (
        <section aria-labelledby="approvals-heading" className="rounded-xl border border-amber-300 bg-amber-50 p-5">
          <h2 id="approvals-heading" className="text-lg font-semibold">
            Companies awaiting approval ({pendingCompanies.length})
          </h2>
          <p className="mt-1 text-sm text-slate-700">Approved companies can register trucks and book slots.</p>
          <ul className="mt-3 divide-y divide-amber-200">
            {pendingCompanies.map((c) => (
              <CompanyRow key={c.id} id={c.id} name={c.full_name} createdAt={c.created_at} onResult={report} />
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="inside-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 id="inside-heading" className="text-lg font-semibold">
            Trucks inside
          </h2>
          {inside.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No trucks are inside the plant.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {inside.map((t) => (
                <InsideRow key={t.gate_entry_id} truck={t} nowMs={now} onResult={report} />
              ))}
            </ul>
          )}
        </section>

        <div className="space-y-6">
          <section aria-labelledby="bays-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 id="bays-heading" className="text-lg font-semibold">
              Loading bays
            </h2>
            <ul className="mt-3 space-y-3">
              {bays.map((b) => (
                <BayRow key={b.id} bay={b} onResult={report} />
              ))}
            </ul>
          </section>

          <section aria-labelledby="events-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 id="events-heading" className="text-lg font-semibold">
              Recent activity
            </h2>
            {events.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No activity recorded yet.</p>
            ) : (
              <ol className="mt-3 divide-y text-sm">
                {events.map((e) => (
                  <li key={e.id} className="py-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{EVENT_LABELS[e.action] ?? e.action}</span>
                      <time className="shrink-0 text-xs text-slate-500" dateTime={e.occurred_at}>
                        {formatIstTime(e.occurred_at)}
                      </time>
                    </div>
                    <p className="text-xs text-slate-600">
                      {[e.truck, e.bay, e.result && e.result !== "OK" ? e.result : null, e.actor_role ? `by ${e.actor_role.replace(/_/g, " ")}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function CompanyRow({ id, name, createdAt, onResult }: { id: string; name: string | null; createdAt: string | null; onResult: (ok: boolean, text: string) => void }) {
  const [pending, start] = useTransition();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div>
        <p className="font-medium">{name || "Unnamed company"}</p>
        {createdAt && <p className="text-xs text-slate-600">Signed up {formatIstDateTime(createdAt)}</p>}
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await approveCompanyAction(id, true);
            onResult(r.ok, `${name || "Company"}: ${r.message}`);
          })
        }
        className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
      >
        {pending ? "Approving…" : "Approve"}
      </button>
    </li>
  );
}

function InsideRow({ truck, nowMs, onResult }: { truck: InsideTruck; nowMs: number; onResult: (ok: boolean, text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  // Exception applies only to trucks that have not finished loading and have no approval yet (D1).
  const canApprove = canApproveExitWithoutLoading(truck.stage, truck.exit_exception_at);
  const trimmed = reason.trim();

  return (
    <li className="rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{truck.registration_number}</p>
          <p className="text-xs text-slate-600">
            {truck.truck_type} · in {formatDuration(truck.entry_time, nowMs)}
            {truck.bay_name ? ` · ${truck.bay_name}` : ""}
          </p>
          {truck.exit_exception_reason && <p className="mt-1 text-xs text-purple-800">Exit approved: {truck.exit_exception_reason}</p>}
        </div>
        <StatusPill status={truck.stage} />
      </div>
      {canApprove && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-3 text-sm font-medium text-purple-800 underline-offset-2 hover:underline">
          Approve exit without loading…
        </button>
      )}
      {truck.stage === "LOADING" && !truck.can_exit && (
        <p className="mt-2 text-xs text-slate-500">Loading is in progress; the operator must complete it before the truck can leave.</p>
      )}
      {open && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!truck.gate_entry_id) return;
            const entryId = truck.gate_entry_id;
            start(async () => {
              const r = await authorizeExitAction(entryId, trimmed);
              if (r.ok) {
                setOpen(false);
                setReason("");
              }
              onResult(r.ok, `${truck.registration_number}: ${r.message}`);
            });
          }}
        >
          <label htmlFor={`reason-${truck.gate_entry_id}`} className="block text-sm font-medium">
            Reason (recorded in the audit log)
          </label>
          <textarea
            id={`reason-${truck.gate_entry_id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            required
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            placeholder="e.g. Material not available; driver sent back"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={pending || trimmed.length < 5} className="rounded-lg bg-purple-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {pending ? "Approving…" : "Approve exit"}
            </button>
            <button type="button" disabled={pending} onClick={() => setOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

function BayRow({ bay, onResult }: { bay: Bay; onResult: (ok: boolean, text: string) => void }) {
  const [pending, start] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const inMaintenance = bay.status === "MAINTENANCE";
  const occupied = bay.status === "OCCUPIED";

  return (
    <li className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-3">
        <span>
          <span className="font-medium">{bay.bay_name}</span>
          <span className="text-sm text-slate-500"> · {bay.supported_truck_type ?? "any type"}</span>
        </span>
        <StatusPill status={bay.status} />
      </div>
      {occupied && <p className="mt-2 text-xs text-slate-500">A truck is at this bay. It can be taken out of service once the bay is free.</p>}
      {!occupied && !confirming && (
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            if (inMaintenance) {
              start(async () => {
                const r = await setBayMaintenanceAction(bay.id, false, "");
                onResult(r.ok, `${bay.bay_name}: ${r.message}`);
              });
            } else setConfirming(true);
          }}
          className="mt-2 text-sm font-medium text-blue-800 underline-offset-2 hover:underline disabled:opacity-50"
        >
          {pending ? "Saving…" : inMaintenance ? "Return to service" : "Take out of service…"}
        </button>
      )}
      {confirming && (
        <form
          className="mt-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await setBayMaintenanceAction(bay.id, true, reason);
              setConfirming(false);
              setReason("");
              onResult(r.ok, `${bay.bay_name}: ${r.message}`);
            });
          }}
        >
          <label htmlFor={`bay-reason-${bay.id}`} className="block text-xs font-medium">
            Reason (optional)
          </label>
          <input
            id={`bay-reason-${bay.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
              Take out of service
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
