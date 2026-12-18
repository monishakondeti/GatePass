// Framework-free engine behind every live screen.
//
// The database is the source of truth. Realtime events only say "something changed"; on each event
// (debounced), on every (re)subscription, when the tab becomes visible again and when the browser comes
// back online, the engine re-runs the authoritative query. Responses that arrive out of order are
// dropped, so an older, slower query can never overwrite a newer result.

export type ConnectionState =
  | "connecting" // first subscription not confirmed yet
  | "live" // subscribed: changes arrive as they happen
  | "reconnecting" // channel error or timeout; the client library is retrying
  | "offline" // browser reports no network
  | "closed"; // channel closed and not retrying

/** Status strings reported by supabase-js RealtimeChannel.subscribe(). */
export type ChannelStatus = "SUBSCRIBED" | "CHANNEL_ERROR" | "TIMED_OUT" | "CLOSED";

export type ChannelAdapter = {
  /** Starts listening. Must return a function that stops listening and releases the channel. */
  subscribe(handlers: { onStatus: (status: ChannelStatus) => void; onChange: () => void }): () => void;
};

export type Scheduler = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
};

const defaultScheduler: Scheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export type LiveSyncOptions<T> = {
  fetch: () => Promise<T>;
  onData: (data: T, at: number) => void;
  onError: (error: unknown) => void;
  onState: (state: ConnectionState) => void;
  /** Events within this window are coalesced into one refetch. */
  debounceMs?: number;
  /** Query immediately on start. Set false when server-rendered data is already on screen; the
   * query on SUBSCRIBED still reconciles anything that changed in between. */
  initialFetch?: boolean;
  scheduler?: Scheduler;
};

export type RefreshReason = "initial" | "event" | "subscribed" | "visible" | "online" | "manual";

export class LiveSync<T> {
  private readonly opts: Required<Omit<LiveSyncOptions<T>, "scheduler">> & { scheduler: Scheduler };
  private requestSeq = 0;
  private appliedSeq = 0;
  private debounceHandle: unknown = null;
  private unsubscribe: (() => void) | null = null;
  private state: ConnectionState = "connecting";
  private disposed = false;
  /** Number of fetches started, for diagnostics and tests. */
  fetchCount = 0;

  constructor(options: LiveSyncOptions<T>) {
    this.opts = { debounceMs: 300, initialFetch: true, scheduler: defaultScheduler, ...options };
  }

  getState(): ConnectionState {
    return this.state;
  }

  start(adapter: ChannelAdapter): void {
    if (this.disposed || this.unsubscribe) return;
    this.setState("connecting");
    this.unsubscribe = adapter.subscribe({
      onStatus: (status) => this.handleStatus(status),
      onChange: () => this.scheduleRefresh(),
    });
    if (this.opts.initialFetch) void this.refresh("initial");
  }

  handleStatus(status: ChannelStatus): void {
    if (this.disposed) return;
    switch (status) {
      case "SUBSCRIBED":
        this.setState("live");
        // Changes made between the last query and this (re)subscription were not delivered:
        // reconcile with the database every time the channel is (re)joined.
        void this.refresh("subscribed");
        break;
      case "CHANNEL_ERROR":
      case "TIMED_OUT":
        if (this.state !== "offline") this.setState("reconnecting");
        break;
      case "CLOSED":
        this.setState("closed");
        break;
    }
  }

  /** Call when the tab becomes visible again (laptop wake, tab switch). */
  handleVisible(): void {
    if (!this.disposed) void this.refresh("visible");
  }

  handleOnline(): void {
    if (this.disposed) return;
    if (this.state === "offline") this.setState("reconnecting");
    void this.refresh("online");
  }

  handleOffline(): void {
    if (!this.disposed) this.setState("offline");
  }

  /** Coalesces bursts of change events into one query. */
  scheduleRefresh(): void {
    if (this.disposed) return;
    const { scheduler, debounceMs } = this.opts;
    if (this.debounceHandle !== null) scheduler.clearTimeout(this.debounceHandle);
    this.debounceHandle = scheduler.setTimeout(() => {
      this.debounceHandle = null;
      void this.refresh("event");
    }, debounceMs);
  }

  async refresh(reason: RefreshReason = "manual"): Promise<void> {
    if (this.disposed) return;
    void reason;
    const seq = ++this.requestSeq;
    this.fetchCount += 1;
    try {
      const data = await this.opts.fetch();
      // Drop stale responses: a query started later has already been applied.
      if (this.disposed || seq < this.appliedSeq) return;
      this.appliedSeq = seq;
      this.opts.onData(data, this.opts.scheduler.now());
    } catch (error) {
      if (this.disposed || seq < this.appliedSeq) return;
      this.opts.onError(error);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.debounceHandle !== null) this.opts.scheduler.clearTimeout(this.debounceHandle);
    this.debounceHandle = null;
    const stop = this.unsubscribe;
    this.unsubscribe = null;
    stop?.();
  }

  private setState(next: ConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.opts.onState(next);
  }
}
