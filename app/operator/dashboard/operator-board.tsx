"use client";

import { useNow } from "@/lib/use-now";
import { useState, useTransition } from "react";
import { LiveStatus } from "@/components/live-status";
import { Notice, StatusPill } from "@/components/page-shell";
import { useLiveData } from "@/lib/realtime/use-live-data";
import { fetchOperatorBoard, type ActiveAssignment, type OperatorBoard as Board } from "@/lib/queries/operations";
import { formatDuration, formatIstTime } from "@/lib/time";
import { completeLoadingAction, startLoadingAction } from "./actions";

export function OperatorBoard({ initial, fresh = true }: { initial: Board; fresh?: boolean }) {
  const live = useLiveData<Board>({
    name: "operator",
    tables: ["gate_entries", "truck_assignments", "loading_bays", "trucks"],
    fetcher: fetchOperatorBoard,
    initial,
    initialIsFresh: fresh,
    errorMessage: "Could not refresh the loading board. It may be out of date.",
  });
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const now = useNow();
  const { queue, bays, assignments } = live.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">
          Bays are assigned automatically, first come first served, to the first free bay that accepts the truck type.
        </p>
        <LiveStatus state={live.state} updatedAt={live.updatedAt} refreshing={live.refreshing} error={live.error} onRefresh={() => void live.refresh()} />
      </div>
      {notice && <Notice kind={notice.ok ? "success" : "error"}>{notice.text}</Notice>}

      <section aria-labelledby="assignments-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 id="assignments-heading" className="text-lg font-semibold">
          Trucks at bays
        </h2>
        {assignments.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No truck is assigned to a bay right now.</p>
        ) : (
          <ul className="mt-3 grid gap-3 md:grid-cols-2">
            {assignments.map((a) => (
              <AssignmentCard
                key={a.id}
                assignment={a}
                nowMs={now}
                onResult={(ok, text) => {
                  setNotice({ ok, text: `${a.truck?.registration_number ?? "Truck"}: ${text}` });
                  void live.refresh();
                }}
              />
            ))}
          </ul>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="queue-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 id="queue-heading" className="text-lg font-semibold">
            Waiting queue
          </h2>
          {queue.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No trucks are waiting for a bay.</p>
          ) : (
            <table className="mt-3 w-full text-left text-sm">
              <thead>
                <tr className="border-b text-slate-500">
                  <th scope="col" className="py-2 pr-3">#</th>
                  <th scope="col" className="py-2 pr-3">Truck</th>
                  <th scope="col" className="py-2 pr-3">Type</th>
                  <th scope="col" className="py-2">Waiting</th>
                </tr>
              </thead>
              <tbody>
                {queue.map((q) => (
                  <tr key={q.gate_entry_id} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-semibold">{q.queue_position}</td>
                    <td className="py-2 pr-3 font-medium">{q.registration_number}</td>
                    <td className="py-2 pr-3">{q.truck_type}</td>
                    <td className="py-2">{formatDuration(q.entry_time, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section aria-labelledby="bays-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 id="bays-heading" className="text-lg font-semibold">
            Loading bays
          </h2>
          {bays.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No loading bays are configured.</p>
          ) : (
            <ul className="mt-3 divide-y text-sm">
              {bays.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <span className="font-medium">{b.bay_name}</span>
                    <span className="text-slate-500"> · {b.supported_truck_type ?? "any type"}</span>
                  </span>
                  <StatusPill status={b.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function AssignmentCard({ assignment, nowMs, onResult }: { assignment: ActiveAssignment; nowMs: number; onResult: (ok: boolean, text: string) => void }) {
  const [pending, startTransition] = useTransition();
  const isAssigned = assignment.status === "ASSIGNED";

  function run() {
    startTransition(async () => {
      const result = isAssigned ? await startLoadingAction(assignment.id) : await completeLoadingAction(assignment.id);
      onResult(result.ok, result.message);
    });
  }

  return (
    <li className="rounded-lg border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold">{assignment.truck?.registration_number ?? "Unknown truck"}</p>
          <p className="text-sm text-slate-600">
            {assignment.truck?.truck_type} · {assignment.bay?.bay_name ?? "-"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {isAssigned
              ? `Assigned ${formatIstTime(assignment.assigned_at)} · waiting ${formatDuration(assignment.assigned_at, nowMs)}`
              : `Loading since ${formatIstTime(assignment.loading_started_at)} · ${formatDuration(assignment.loading_started_at, nowMs)}`}
          </p>
        </div>
        <StatusPill status={assignment.status} />
      </div>
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className={`mt-3 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${isAssigned ? "bg-blue-700 hover:bg-blue-800" : "bg-emerald-700 hover:bg-emerald-800"}`}
      >
        {pending ? "Saving…" : isAssigned ? "Start loading" : "Complete loading"}
      </button>
    </li>
  );
}
