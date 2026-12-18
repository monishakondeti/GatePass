"use client";

import type { ConnectionState } from "@/lib/realtime/live-sync";
import { formatIstTime } from "@/lib/time";

const LABELS: Record<ConnectionState, { text: string; className: string; dot: string }> = {
  connecting: { text: "Connecting…", className: "border-slate-300 bg-slate-50 text-slate-700", dot: "bg-slate-400" },
  live: { text: "Live", className: "border-emerald-300 bg-emerald-50 text-emerald-800", dot: "bg-emerald-500" },
  reconnecting: { text: "Reconnecting…", className: "border-amber-300 bg-amber-50 text-amber-900", dot: "bg-amber-500" },
  offline: { text: "Offline", className: "border-red-300 bg-red-50 text-red-800", dot: "bg-red-500" },
  closed: { text: "Not receiving updates", className: "border-red-300 bg-red-50 text-red-800", dot: "bg-red-500" },
};

/**
 * Truthful connection indicator: "Live" only while the Realtime channel is subscribed. The time shows
 * when the data on screen was last confirmed by a database query, not when an event arrived.
 */
export function LiveStatus({
  state,
  updatedAt,
  refreshing,
  error,
  onRefresh,
}: {
  state: ConnectionState;
  updatedAt: number | null;
  refreshing?: boolean;
  error?: string | null;
  onRefresh?: () => void;
}) {
  const label = LABELS[state];
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
      <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${label.className}`}>
        <span className={`h-2 w-2 rounded-full ${label.dot}`} aria-hidden="true" />
        {label.text}
      </span>
      <span className="text-slate-500">
        {refreshing ? "Refreshing…" : updatedAt ? `Updated ${formatIstTime(updatedAt)}` : "Not loaded yet"}
      </span>
      {onRefresh && (
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="rounded-md border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Refresh now
        </button>
      )}
      {error && (
        <span role="alert" className="text-red-700">
          {error}
        </span>
      )}
    </div>
  );
}
