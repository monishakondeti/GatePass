import type { RealtimeChannel } from "@supabase/supabase-js";
import type { GatePassClient } from "@/lib/supabase/types";
import type { ChannelAdapter, ChannelStatus } from "@/lib/realtime/live-sync";

export type WatchedTable =
  | "bookings"
  | "gate_passes"
  | "gate_entries"
  | "truck_assignments"
  | "loading_bays"
  | "trucks"
  | "profiles"
  | "operational_events";

let channelCounter = 0;

/**
 * Subscribes to postgres_changes on the given tables. Realtime applies the user's RLS policies, so each
 * role only receives events for rows it may read. The topic gets a unique suffix per mount, so React
 * Strict Mode double-mounts and two widgets on one page never share (or tear down) each other's channel.
 */
export function supabaseTablesAdapter(supabase: GatePassClient, name: string, tables: WatchedTable[]): ChannelAdapter {
  return {
    subscribe({ onStatus, onChange }) {
      channelCounter += 1;
      const topic = `gatepass:${name}:${channelCounter}:${Math.random().toString(36).slice(2, 8)}`;
      let channel: RealtimeChannel = supabase.channel(topic);
      for (const table of tables) {
        channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, () => onChange());
      }
      channel.subscribe((status) => onStatus(status as ChannelStatus));
      return () => {
        void supabase.removeChannel(channel);
      };
    },
  };
}
