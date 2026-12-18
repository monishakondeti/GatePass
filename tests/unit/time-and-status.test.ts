import { describe, expect, it } from "vitest";
import { formatDuration, formatIstDateTime, formatIstTime } from "@/lib/time";
import { canExit, canApproveExitWithoutLoading, displayPassStatus, statusLabel } from "@/lib/domain/status";
import { canCancelBooking, canReissuePass } from "@/lib/booking/eligibility";
import { istDayStartIso } from "@/lib/queries/operations";

describe("IST formatting", () => {
  it("formats in IST regardless of the host time zone", () => {
    // 2026-12-17T06:30:00Z is 12:00 IST.
    expect(formatIstTime("2026-12-17T06:30:00Z")).toBe("12:00:00 IST");
    expect(formatIstDateTime("2026-12-17T18:45:00Z")).toMatch(/18 Dec 2026.*00:15 IST/);
    expect(formatIstDateTime(null)).toBe("-");
    expect(formatIstDateTime("not a date")).toBe("-");
  });

  it("formats durations", () => {
    const t0 = Date.parse("2026-12-17T00:00:00Z");
    expect(formatDuration("2026-12-17T00:00:00Z", t0 + 30_000)).toBe("under 1 min");
    expect(formatDuration("2026-12-17T00:00:00Z", t0 + 12 * 60_000)).toBe("12 min");
    expect(formatDuration("2026-12-17T00:00:00Z", t0 + 65 * 60_000)).toBe("1 h 05 min");
    expect(formatDuration("2026-12-17T00:00:00Z", t0 - 60_000)).toBe("under 1 min");
    expect(formatDuration(null, t0)).toBe("-");
  });

  it("computes the IST day start", () => {
    expect(istDayStartIso(new Date("2026-12-17T20:00:00Z"))).toBe("2026-12-17T18:30:00.000Z");
    expect(istDayStartIso(new Date("2026-12-17T10:00:00Z"))).toBe("2026-12-16T18:30:00.000Z");
  });
});

describe("status rules", () => {
  const now = Date.parse("2026-12-17T10:00:00Z");
  it("shows an ACTIVE pass past expiry as EXPIRED", () => {
    expect(displayPassStatus("ACTIVE", "2026-12-17T09:00:00Z", now)).toBe("EXPIRED");
    expect(displayPassStatus("ACTIVE", "2026-12-17T11:00:00Z", now)).toBe("ACTIVE");
    expect(displayPassStatus("USED", "2026-12-17T09:00:00Z", now)).toBe("USED");
  });
  it("labels", () => {
    expect(statusLabel("NO_SHOW")).toBe("No-show");
    expect(statusLabel("READY_TO_EXIT")).toBe("Ready to exit");
    expect(statusLabel(null)).toBe("-");
  });
  it("exit rules (D1)", () => {
    expect(canExit("COMPLETED", null)).toBe(true);
    expect(canExit("LOADING", null)).toBe(false);
    expect(canExit(null, "2026-12-17T09:00:00Z")).toBe(true);
    expect(canApproveExitWithoutLoading("LOADING", null)).toBe(false);
    expect(canApproveExitWithoutLoading("WAITING", null)).toBe(true);
  });
  it("cancel and reissue eligibility", () => {
    expect(canCancelBooking("BOOKED", "ACTIVE")).toBe(true);
    expect(canCancelBooking("BOOKED", "USED")).toBe(false);
    expect(canCancelBooking("NO_SHOW", "EXPIRED")).toBe(false);
    expect(canReissuePass("BOOKED", "ACTIVE", "2026-12-17T11:00:00Z", now)).toBe(true);
    expect(canReissuePass("BOOKED", "ACTIVE", "2026-12-17T09:00:00Z", now)).toBe(false);
  });
});
