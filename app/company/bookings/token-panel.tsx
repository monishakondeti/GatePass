
"use client";

import { useState } from "react";
import { GatePassQr } from "@/components/qr-code";

type TokenPanelProps = {
  title: string;
  token: string;
  expiresAt: string;
  onDismiss?: () => void;
};

export function TokenPanel({
  title,
  token,
  expiresAt,
  onDismiss,
}: TokenPanelProps) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(token);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  function printGatePass() {
    window.print();
  }

  const expiry = new Date(expiresAt);
  const expiryText = Number.isNaN(expiry.getTime())
    ? "-"
    : expiry.toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }) + " IST";

  return (
    <>
      <style jsx global>{`
        @media print {
          body * {
            visibility: hidden !important;
          }

          .gatepass-print-area,
          .gatepass-print-area * {
            visibility: visible !important;
          }

          .gatepass-print-area {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            border: 1px solid #999 !important;
            background: white !important;
            color: black !important;
            padding: 24px !important;
            margin: 0 !important;
            box-shadow: none !important;
          }

          .gatepass-no-print {
            display: none !important;
          }
        }
      `}</style>

      <div
        role="status"
        className="gatepass-print-area rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-emerald-950"
      >
        <p className="text-lg font-bold">{title}</p>

        <p className="mt-3 text-sm font-medium">Gate pass QR code</p>

        <div className="mt-2">
          <GatePassQr value={token} />
        </div>

        <p className="mt-3 text-sm font-medium">Gate pass token</p>

        <code className="mt-1 block break-all rounded-md bg-white p-3 font-mono text-sm text-gray-900">
          {token}
        </code>

        <p className="mt-3 text-sm font-medium">
          Pass expires: {expiryText}
        </p>

        <div className="gatepass-no-print mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={printGatePass}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-900 hover:bg-gray-100"
          >
            Print gate pass
          </button>

          <button
            type="button"
            onClick={copyToken}
            className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700"
          >
            {copyState === "copied" ? "Copied" : "Copy token"}
          </button>

          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg border border-emerald-400 px-4 py-2 text-sm font-medium hover:bg-emerald-100"
            >
              Hide token
            </button>
          )}

          {copyState === "failed" && (
            <span role="alert" className="text-sm text-red-700">
              Could not copy automatically. Select the token above and copy it manually.
            </span>
          )}
        </div>

        <p className="gatepass-no-print mt-3 text-xs text-emerald-900">
          Save this token now. It is shown only once and is not stored in your
          booking history. If you lose it, use Reissue gate pass on the booking.
        </p>
      </div>
    </>
  );
}
