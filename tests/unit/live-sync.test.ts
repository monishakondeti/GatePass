import { describe, expect, it } from "vitest";
import { LiveSync, type ChannelAdapter, type ChannelStatus, type ConnectionState, type Scheduler } from "@/lib/realtime/live-sync";

class FakeScheduler implements Scheduler {
  t = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private next = 1;
  setTimeout(fn: () => void, ms: number) {
    const id = this.next++;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  }
  clearTimeout(handle: unknown) {
    this.timers.delete(handle as number);
  }
  now() {
    return this.t;
  }
  advance(ms: number) {
    this.t += ms;
    for (const [id, timer] of [...this.timers]) {
      if (timer.at <= this.t) {
        this.timers.delete(id);
        timer.fn();
      }
    }
  }
  pending() {
    return this.timers.size;
  }
}

class FakeChannel implements ChannelAdapter {
  status?: (s: ChannelStatus) => void;
  change?: () => void;
  unsubscribed = 0;
  subscribe(h: { onStatus: (s: ChannelStatus) => void; onChange: () => void }) {
    this.status = h.onStatus;
    this.change = h.onChange;
    return () => {
      this.unsubscribed += 1;
    };
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(fetchImpl: () => Promise<number>, initialFetch = false) {
  const scheduler = new FakeScheduler();
  const channel = new FakeChannel();
  const states: ConnectionState[] = [];
  const data: number[] = [];
  const errors: unknown[] = [];
  const sync = new LiveSync<number>({
    fetch: fetchImpl,
    onData: (d) => data.push(d),
    onError: (e) => errors.push(e),
    onState: (s) => states.push(s),
    debounceMs: 300,
    initialFetch,
    scheduler,
  });
  sync.start(channel);
  return { sync, scheduler, channel, states, data, errors };
}

describe("LiveSync", () => {
  it("reports Live only after SUBSCRIBED, and refetches on every (re)subscription", async () => {
    let n = 0;
    const { sync, channel, states, data } = setup(async () => ++n);
    expect(sync.getState()).toBe("connecting");
    expect(sync.fetchCount).toBe(0);

    channel.status!("SUBSCRIBED");
    await flush();
    expect(states.at(-1)).toBe("live");
    expect(data).toEqual([1]);

    // Connection drops: state is honest, no fetch yet.
    channel.status!("CHANNEL_ERROR");
    expect(sync.getState()).toBe("reconnecting");
    channel.status!("TIMED_OUT");
    expect(sync.getState()).toBe("reconnecting");

    // Rejoin: missed changes are reconciled by a fresh query.
    channel.status!("SUBSCRIBED");
    await flush();
    expect(sync.getState()).toBe("live");
    expect(data).toEqual([1, 2]);
  });

  it("coalesces a burst of change events into one query", async () => {
    let n = 0;
    const { sync, channel, scheduler, data } = setup(async () => ++n);
    for (let i = 0; i < 10; i++) {
      channel.change!();
      scheduler.advance(50);
    }
    expect(sync.fetchCount).toBe(0);
    scheduler.advance(300);
    await flush();
    expect(sync.fetchCount).toBe(1);
    expect(data).toEqual([1]);
  });

  it("drops a slower, older response so it never overwrites newer data", async () => {
    const resolvers: Array<(v: number) => void> = [];
    const { sync, data } = setup(() => new Promise<number>((r) => resolvers.push(r)));
    const first = sync.refresh("manual");
    const second = sync.refresh("manual");
    resolvers[1](2); // newer query answers first
    await second;
    resolvers[0](1); // older query answers late
    await first;
    expect(data).toEqual([2]);
  });

  it("ignores errors from stale requests and reports current ones", async () => {
    let call = 0;
    const resolvers: Array<{ ok: (v: number) => void; fail: (e: unknown) => void }> = [];
    const { sync, data, errors } = setup(
      () =>
        new Promise<number>((ok, fail) => {
          call += 1;
          resolvers.push({ ok, fail });
        }),
    );
    const a = sync.refresh();
    const b = sync.refresh();
    resolvers[1].ok(5);
    await b;
    resolvers[0].fail(new Error("late failure"));
    await a;
    expect(errors).toHaveLength(0);
    const c = sync.refresh();
    resolvers[2].fail(new Error("network"));
    await c;
    expect(errors).toHaveLength(1);
    expect(data).toEqual([5]);
    expect(call).toBe(3);
  });

  it("goes offline and refetches when the browser comes back online or the tab is shown", async () => {
    let n = 0;
    const { sync, data } = setup(async () => ++n);
    sync.handleOffline();
    expect(sync.getState()).toBe("offline");
    sync.handleOnline();
    expect(sync.getState()).toBe("reconnecting");
    await flush();
    sync.handleVisible();
    await flush();
    expect(data).toEqual([1, 2]);
  });

  it("does an initial query when asked to", async () => {
    const { data } = setup(async () => 7, true);
    await flush();
    expect(data).toEqual([7]);
  });

  it("dispose releases the channel, cancels pending refetches and ignores in-flight results", async () => {
    let resolve!: (v: number) => void;
    const { sync, channel, scheduler, data } = setup(() => new Promise<number>((r) => (resolve = r)));
    channel.change!();
    expect(scheduler.pending()).toBe(1);
    const inflight = sync.refresh();
    sync.dispose();
    expect(channel.unsubscribed).toBe(1);
    expect(scheduler.pending()).toBe(0);
    resolve(1);
    await inflight;
    expect(data).toEqual([]);
    channel.status!("SUBSCRIBED");
    await flush();
    expect(sync.fetchCount).toBe(1);
    sync.dispose();
    expect(channel.unsubscribed).toBe(1);
  });

  it("reports CLOSED as not receiving updates", () => {
    const { sync, channel } = setup(async () => 1);
    channel.status!("CLOSED");
    expect(sync.getState()).toBe("closed");
  });
});
