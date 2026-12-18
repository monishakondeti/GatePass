"use client";

import { useState, useTransition } from "react";
import { cancelBookingAction, reissueGatePassAction } from "./actions";
import { TokenPanel } from "./token-panel";

type Props = {
  bookingId: string;
  canCancel: boolean;
  canReissue: boolean;
};

type Notice = { kind: "error" | "success"; text: string };

/** Cancel / reissue buttons for one booking. Only rendered when the backend rules allow them. */
export function BookingActions({ bookingId, canCancel, canReissue }: Props) {
  const [isPending, startTransition] = useTransition();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [reissued, setReissued] = useState<{ token: string; expiresAt: string } | null>(null);

  function cancel() {
    setNotice(null);
    startTransition(async () => {
      const result = await cancelBookingAction(bookingId);
      setConfirmingCancel(false);
      if (result.error) setNotice({ kind: "error", text: result.error });
      else setNotice({ kind: "success", text: result.success ?? "Booking cancelled." });
    });
  }

  function reissue() {
    setNotice(null);
    setReissued(null);
    startTransition(async () => {
      const result = await reissueGatePassAction(bookingId);
      if (result.error) setNotice({ kind: "error", text: result.error });
      else if (result.success) {
        setReissued({ token: result.success.token, expiresAt: result.success.expiresAt });
      }
    });
  }

  if (!canCancel && !canReissue && !notice && !reissued) return null;

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {canReissue && (
          <button
            type="button"
            onClick={reissue}
            disabled={isPending}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending && !confirmingCancel ? "Working..." : "Reissue gate pass"}
          </button>
        )}

        {canCancel && !confirmingCancel && (
          <button
            type="button"
            onClick={() => setConfirmingCancel(true)}
            disabled={isPending}
            className="rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel booking
          </button>
        )}

        {canCancel && confirmingCancel && (
          <>
            <span className="text-sm text-gray-700">Cancel this booking and its gate pass?</span>
            <button
              type="button"
              onClick={cancel}
              disabled={isPending}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isPending ? "Cancelling..." : "Yes, cancel"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingCancel(false)}
              disabled={isPending}
              className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-gray-100 disabled:opacity-50"
            >
              Keep booking
            </button>
          </>
        )}
      </div>

      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-lg border p-3 text-sm ${
            notice.kind === "error"
              ? "border-red-300 bg-red-50 text-red-800"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {notice.text}
        </p>
      )}

      {reissued && (
        <TokenPanel
          title="Gate pass reissued. Earlier tokens no longer work."
          token={reissued.token}
          expiresAt={reissued.expiresAt}
          onDismiss={() => setReissued(null)}
        />
      )}
    </div>
  );
}
