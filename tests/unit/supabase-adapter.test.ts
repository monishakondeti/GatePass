import { describe, expect, it } from "vitest";
import { supabaseTablesAdapter } from "@/lib/realtime/supabase-adapter";
import type { GatePassClient } from "@/lib/supabase/types";
import type { ChannelStatus } from "@/lib/realtime/live-sync";

type Listener = { filter: { event: string; schema: string; table: string }; cb: () => void };

function fakeClient() {
  const channels: Array<{ topic: string; listeners: Listener[]; statusCb?: (s: string) => void }> = [];
  const removed: string[] = [];
  const client = {
    channel(topic: string) {
      const record = { topic, listeners: [] as Listener[], statusCb: undefined as ((s: string) => void) | undefined };
      channels.push(record);
      const ch = {
        topic,
        on(_type: string, filter: Listener["filter"], cb: () => void) {
          record.listeners.push({ filter, cb });
          return ch;
        },
        subscribe(cb: (s: string) => void) {
          record.statusCb = cb;
          return ch;
        },
      };
      return ch;
    },
    async removeChannel(ch: { topic: string }) {
      removed.push(ch.topic);
      return "ok";
    },
  };
  return { client: client as unknown as GatePassClient, channels, removed };
}

describe("supabaseTablesAdapter", () => {
  it("listens to every table on one uniquely named channel and forwards status and changes", () => {
    const { client, channels, removed } = fakeClient();
    const adapter = supabaseTablesAdapter(client, "guard", ["gate_entries", "truck_assignments"]);
    const statuses: ChannelStatus[] = [];
    let changes = 0;
    const stop1 = adapter.subscribe({ onStatus: (s) => statuses.push(s), onChange: () => (changes += 1) });
    const stop2 = adapter.subscribe({ onStatus: () => undefined, onChange: () => undefined });

    expect(channels).toHaveLength(2);
    expect(channels[0].topic).not.toBe(channels[1].topic);
    expect(channels[0].topic.startsWith("gatepass:guard:")).toBe(true);
    expect(channels[0].listeners.map((l) => l.filter)).toEqual([
      { event: "*", schema: "public", table: "gate_entries" },
      { event: "*", schema: "public", table: "truck_assignments" },
    ]);

    channels[0].statusCb!("SUBSCRIBED");
    channels[0].listeners[1].cb();
    expect(statuses).toEqual(["SUBSCRIBED"]);
    expect(changes).toBe(1);

    stop1();
    expect(removed).toEqual([channels[0].topic]);
    stop2();
    expect(removed).toEqual([channels[0].topic, channels[1].topic]);
  });
});
