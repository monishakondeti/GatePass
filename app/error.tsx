"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[app] page error", error.digest ?? "");
  }, [error]);

  return (
    <div className="flex min-h-svh items-center justify-center p-6">
      <div role="alert" className="w-full max-w-md rounded-xl border border-red-200 bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold">This page could not be loaded</h1>
        <p className="mt-2 text-sm text-slate-600">
          Something went wrong while loading GatePass data. Check the connection and try again.
          {error.digest ? ` Reference: ${error.digest}` : ""}
        </p>
        <button type="button" onClick={reset} className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
          Try again
        </button>
      </div>
    </div>
  );
}
