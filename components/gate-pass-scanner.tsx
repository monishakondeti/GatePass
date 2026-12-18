"use client";

import { useEffect, useRef, useState } from "react";
import { Html5Qrcode, Html5QrcodeScannerState } from "html5-qrcode";
import { verifyGatePassAction, type ScanResult } from "@/app/guard/dashboard/actions";
import { formatIstDateTime } from "@/lib/time";

const READER_ID = "gatepass-qr-reader";
/** Ignore the same QR read again within this window (the camera sees it many times per second). */
const DUPLICATE_WINDOW_MS = 5000;

export function GatePassScanner({ onProcessed }: { onProcessed?: (result: ScanResult) => void }) {
  const scanner = useRef<Html5Qrcode | null>(null);
  const processing = useRef(false);
  const lastRead = useRef<{ text: string; at: number } | null>(null);

  const [camera, setCamera] = useState<"off" | "scanning" | "paused">("off");
  const [busy, setBusy] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [result, setResult] = useState<ScanResult | null>(null);
  const [cameraError, setCameraError] = useState("");

  async function verify(token: string) {
    const value = token.trim();
    if (processing.current || !value) return;
    processing.current = true;
    setBusy(true);
    setResult(null);
    try {
      const response = await verifyGatePassAction(value);
      setResult(response);
      setManualToken("");
      onProcessed?.(response);
    } catch {
      setResult({ ok: false, message: "Unable to verify this gate pass. Please try again." });
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  function onDecoded(text: string) {
    const now = Date.now();
    if (lastRead.current && lastRead.current.text === text && now - lastRead.current.at < DUPLICATE_WINDOW_MS) return;
    lastRead.current = { text, at: now };
    // Pause (keep the camera stream) while the result is on screen; "Scan next" resumes instantly.
    try {
      scanner.current?.pause(true);
      setCamera("paused");
    } catch {
      // pause() throws if the scanner was not running; nothing to do.
    }
    void verify(text);
  }

  async function startCamera() {
    if (busy || camera !== "off") return;
    setCameraError("");
    setResult(null);
    try {
      const instance = new Html5Qrcode(READER_ID);
      scanner.current = instance;
      await instance.start({ facingMode: "environment" }, { fps: 10, qrbox: { width: 240, height: 240 } }, onDecoded, () => undefined);
      setCamera("scanning");
    } catch {
      scanner.current = null;
      setCamera("off");
      setCameraError("The camera could not start. Allow camera access, or type the token below.");
    }
  }

  function scanNext() {
    setResult(null);
    lastRead.current = null;
    const instance = scanner.current;
    if (instance && instance.getState() === Html5QrcodeScannerState.PAUSED) {
      instance.resume();
      setCamera("scanning");
    }
  }

  async function stopCamera() {
    const instance = scanner.current;
    scanner.current = null;
    setCamera("off");
    if (instance) {
      try {
        if (instance.getState() !== Html5QrcodeScannerState.NOT_STARTED) await instance.stop();
        instance.clear();
      } catch {
        // already stopped
      }
    }
  }

  useEffect(() => {
    return () => {
      const instance = scanner.current;
      scanner.current = null;
      if (instance) {
        try {
          if (instance.getState() !== Html5QrcodeScannerState.NOT_STARTED) void instance.stop().catch(() => undefined);
        } catch {
          // ignore on unmount
        }
      }
    };
  }, []);

  return (
    <section aria-labelledby="scan-heading" className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 id="scan-heading" className="text-lg font-semibold">
        Scan gate pass
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Scan the driver&apos;s QR code or type the token. The database checks the pass, records the entry once and assigns a bay.
      </p>

      <div id={READER_ID} className="mt-4 max-w-md overflow-hidden rounded-lg" />

      <div className="mt-3 flex flex-wrap gap-2">
        {camera === "off" && (
          <button type="button" onClick={startCamera} disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
            Start camera
          </button>
        )}
        {camera === "paused" && (
          <button type="button" onClick={scanNext} disabled={busy} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
            Scan next pass
          </button>
        )}
        {camera !== "off" && (
          <button type="button" onClick={stopCamera} className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50">
            Stop camera
          </button>
        )}
      </div>
      {cameraError && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {cameraError}
        </p>
      )}

      <form
        className="mt-5 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void verify(manualToken);
        }}
      >
        <label htmlFor="manual-token" className="sr-only">
          Gate-pass token
        </label>
        <input
          id="manual-token"
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder="Or type the gate-pass token"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
        />
        <button type="submit" disabled={busy || !manualToken.trim()} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {busy ? "Verifying…" : "Verify token"}
        </button>
      </form>

      {busy && <p className="mt-4 text-sm text-blue-700">Verifying the pass…</p>}

      {result && (
        <div
          role="status"
          className={`mt-4 rounded-lg border p-4 ${result.ok ? "border-emerald-300 bg-emerald-50 text-emerald-950" : "border-red-300 bg-red-50 text-red-900"}`}
        >
          <p className="text-base font-bold">{result.ok ? "Entry recorded" : "Entry refused"}</p>
          <p className="mt-1 text-sm">{result.message}</p>
          {(result.registrationNumber || result.truckType) && (
            <p className="mt-2 text-sm">
              <strong>{result.registrationNumber}</strong>
              {result.truckType ? ` · ${result.truckType}` : ""}
            </p>
          )}
          {result.ok && result.entryTime && <p className="mt-1 text-sm">Entered {formatIstDateTime(result.entryTime)}</p>}
          {result.ok && result.nextStep?.kind === "bay" && (
            <p className="mt-2 rounded-md bg-white px-3 py-2 text-sm font-semibold text-emerald-900">Send the truck to {result.nextStep.bayName}.</p>
          )}
          {result.ok && result.nextStep?.kind === "queue" && (
            <p className="mt-2 rounded-md bg-white px-3 py-2 text-sm font-semibold text-emerald-900">
              No compatible bay is free. The truck is number {result.nextStep.position} in the waiting queue.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
