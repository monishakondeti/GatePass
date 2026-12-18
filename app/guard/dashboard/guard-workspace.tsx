"use client";

import { useNow } from "@/lib/use-now";
import { useMemo, useState, useTransition } from "react";
import { GatePassScanner } from "@/components/gate-pass-scanner";
import { LiveStatus } from "@/components/live-status";
import { Notice, StatusPill } from "@/components/page-shell";
import { useLiveData } from "@/lib/realtime/use-live-data";
import { fetchGuardBoard, type GuardBoard, type InsideTruck } from "@/lib/queries/operations";
import { formatDuration, formatIstDateTime, formatIstTime } from "@/lib/time";
import { recordTruckExitAction } from "./actions";

export function GuardWorkspace({ initial, fresh = true }: { initial: GuardBoard; fresh?: boolean }) {
  const live = useLiveData<GuardBoard>({
    name: "guard",
    tables: ["gate_entries", "truck_assignments", "loading_bays", "trucks"],
    fetcher: fetchGuardBoard,
    initial,
    initialIsFresh: fresh,
    errorMessage: "Could not refresh the gate view. The list may be out of date.",
  });
  const [search, setSearch] = useState("");
  const [exitNotice, setExitNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const now = useNow();

  const inside = useMemo(() => {
    const term = search.trim().toUpperCase().replace(/\s+/g, "");
    const rows = live.data.inside;
    const filtered = term ? rows.filter((r) => (r.registration_number ?? "").toUpperCase().replace(/\s+/g, "").includes(term)) : rows;
    // Trucks that may leave first, then by entry time.
    return [...filtered].sort((a, b) => Number(b.can_exit) - Number(a.can_exit) || (a.entry_time ?? "").localeCompare(b.entry_time ?? ""));
  }, [live.data.inside, search]);
  const readyCount = live.data.inside.filter((r) => r.can_exit).length;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-6">
        <GatePassScanner onProcessed={() => void live.refresh()} />
        <section aria-labelledby="activity-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 id="activity-heading" className="text-lg font-semibold">
            Today at the gate
          </h2>
          {live.data.activity.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No entries or exits recorded today.</p>
          ) : (
            <ul className="mt-3 divide-y text-sm">
              {live.data.activity.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="font-medium">{a.truck?.registration_number ?? "Unknown truck"}</span>
                  <span className="text-slate-600">
                    In {formatIstTime(a.entry_time)}
                    {a.exit_time ? ` · Out ${formatIstTime(a.exit_time)}` : " · inside"}
                    {a.exit_exception_at ? " · left without loading" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="inside-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="inside-heading" className="text-lg font-semibold">
              Trucks inside the plant
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {live.data.inside.length} inside · {readyCount} ready to exit
            </p>
          </div>
          <LiveStatus state={live.state} updatedAt={live.updatedAt} refreshing={live.refreshing} error={live.error} onRefresh={() => void live.refresh()} />
        </div>

        <label htmlFor="truck-search" className="mt-4 block text-sm font-medium">
          Find by registration number
        </label>
        <input
          id="truck-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="e.g. AP31AB1234"
          autoComplete="off"
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase"
        />

        {exitNotice && (
          <div className="mt-4">
            <Notice kind={exitNotice.ok ? "success" : "error"}>{exitNotice.text}</Notice>
          </div>
        )}

        {inside.length === 0 ? (
          <p className="mt-4 text-sm text-slate-500">{search ? "No truck inside matches that registration." : "No trucks are inside the plant."}</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {inside.map((truck) => (
              <InsideRow
                key={truck.gate_entry_id}
                truck={truck}
                nowMs={now}
                onDone={(ok, text) => {
                  setExitNotice({ ok, text: `${truck.registration_number}: ${text}` });
                  void live.refresh();
                }}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function InsideRow({ truck, nowMs, onDone }: { truck: InsideTruck; nowMs: number; onDone: (ok: boolean, text: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();

  function recordExit() {
    const entryId = truck.gate_entry_id;
    if (!entryId) return;
    startTransition(async () => {
      const result = await recordTruckExitAction(entryId);
      setConfirming(false);
      onDone(result.ok, result.message);
    });
  }

  return (
    <li className={`rounded-lg border p-4 ${truck.can_exit ? "border-emerald-300 bg-emerald-50/40" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-lg font-semibold tracking-wide">{truck.registration_number}</p>
          <p className="text-sm text-slate-600">
            {truck.truck_type} · {truck.driver_name}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Entered {formatIstDateTime(truck.entry_time)} · {formatDuration(truck.entry_time, nowMs)} inside
            {truck.bay_name ? ` · ${truck.bay_name}` : ""}
          </p>
          {truck.exit_exception_reason && <p className="mt-1 text-xs text-purple-800">Manager-approved exit: {truck.exit_exception_reason}</p>}
        </div>
        <StatusPill status={truck.stage} />
      </div>

      {truck.can_exit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!confirming ? (
            <button type="button" onClick={() => setConfirming(true)} disabled={pending} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
              Record exit
            </button>
          ) : (
            <>
              <span className="text-sm">Confirm {truck.registration_number} is leaving now?</span>
              <button type="button" onClick={recordExit} disabled={pending} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {pending ? "Recording…" : "Yes, record exit"}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={pending} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
                Cancel
              </button>
            </>
          )}
        </div>
      )}
    </li>
  );
}
