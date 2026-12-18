"use client";

import { useCallback } from "react";
import { LiveStatus } from "@/components/live-status";
import { useLiveData } from "@/lib/realtime/use-live-data";
import { fetchCompanyOverview, type CompanyOverview } from "@/lib/queries/company";
import type { GatePassClient } from "@/lib/supabase/types";

export function CompanyOverviewTiles({ userId, initial, fresh = true }: { userId: string; initial: CompanyOverview; fresh?: boolean }) {
  const fetcher = useCallback((supabase: GatePassClient) => fetchCompanyOverview(supabase, userId), [userId]);
  const live = useLiveData<CompanyOverview>({
    name: "company-overview",
    tables: ["trucks", "bookings", "gate_entries", "profiles"],
    fetcher,
    initial,
    initialIsFresh: fresh,
  });
  const o = live.data;
  const tiles: Array<[string, number]> = [
    ["Registered trucks", o.trucks],
    ["Upcoming bookings", o.upcoming],
    ["Inside the plant now", o.inside],
    ["No-shows", o.noShows],
  ];
  return (
    <section aria-label="Your figures">
      <div className="mb-3 flex justify-end">
        <LiveStatus state={live.state} updatedAt={live.updatedAt} refreshing={live.refreshing} error={live.error} onRefresh={() => void live.refresh()} />
      </div>
      {!o.approved && (
        <p role="status" className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Your company account is awaiting manager approval. This page updates by itself when it is approved.
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
