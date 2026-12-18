"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { GatePassClient } from "@/lib/supabase/types";
import { LiveSync, type ConnectionState } from "@/lib/realtime/live-sync";
import { supabaseTablesAdapter, type WatchedTable } from "@/lib/realtime/supabase-adapter";

export type LiveData<T> = {
  data: T;
  error: string | null;
  state: ConnectionState;
  /** When the data on screen was last confirmed against the database (ms since epoch). */
  updatedAt: number | null;
  refreshing: boolean;
  refresh: () => Promise<void>;
};

type Options<T> = {
  /** Short name for the channel topic and logs. */
  name: string;
  tables: WatchedTable[];
  /** Authoritative query. Must throw on error. */
  fetcher: (supabase: GatePassClient) => Promise<T>;
  initial: T;
  /** True when `initial` came from the server render. */
  initialIsFresh?: boolean;
  debounceMs?: number;
  /** Message shown when a refresh fails (never the raw database error). */
  errorMessage?: string;
};

export function useLiveData<T>({
  name,
  tables,
  fetcher,
  initial,
  initialIsFresh = true,
  debounceMs,
  errorMessage = "Could not refresh. Showing the last data received.",
}: Options<T>): LiveData<T> {
  const [data, setData] = useState<T>(initial);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [updatedAt, setUpdatedAt] = useState<number | null>(() => (initialIsFresh ? Date.now() : null));
  const [refreshing, setRefreshing] = useState(false);
  const syncRef = useRef<LiveSync<T> | null>(null);
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  const tablesKey = tables.join(",");

  useEffect(() => {
    const supabase = createClient();
    const sync = new LiveSync<T>({
      fetch: async () => {
        setRefreshing(true);
        try {
          return await fetcherRef.current(supabase);
        } finally {
          setRefreshing(false);
        }
      },
      onData: (next, at) => {
        setData(next);
        setError(null);
        setUpdatedAt(at);
      },
      onError: (err) => {
        console.error(`[live:${name}] refresh failed`, err);
        setError(errorMessage);
      },
      onState: setState,
      debounceMs,
      initialFetch: !initialIsFresh,
    });
    syncRef.current = sync;
    sync.start(supabaseTablesAdapter(supabase, name, tablesKey.split(",") as WatchedTable[]));

    const onVisibility = () => {
      if (document.visibilityState === "visible") sync.handleVisible();
    };
    const onOnline = () => sync.handleOnline();
    const onOffline = () => sync.handleOffline();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (typeof navigator !== "undefined" && navigator.onLine === false) sync.handleOffline();

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      sync.dispose();
      if (syncRef.current === sync) syncRef.current = null;
    };
  }, [name, tablesKey, debounceMs, initialIsFresh, errorMessage]);

  const refresh = useCallback(async () => {
    await syncRef.current?.refresh("manual");
  }, []);

  return { data, error, state, updatedAt, refreshing, refresh };
}
