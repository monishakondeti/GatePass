import { describe, expect, it } from "vitest";
import { getSlotDays, slotInstantMs, validateSlot } from "@/lib/booking/slots";

describe("booking slots (IST)", () => {
  const now = new Date("2026-12-17T06:10:00Z"); // 11:40 IST

  it("only offers future whole hours within 14 days", () => {
    const days = getSlotDays(now);
    expect(days[0].date).toBe("2026-12-17");
    expect(days[0].hours[0]).toBe(12);
    const last = days.at(-1)!;
    expect(last.date).toBe("2026-12-31");
    expect(last.hours.at(-1)).toBe(11);
  });

  it("validates and builds an explicit +05:30 timestamp", () => {
    expect(validateSlot("2026-12-17", 12, now)).toEqual({ ok: true, iso: "2026-12-17T12:00:00+05:30" });
    expect(validateSlot("2026-12-17", 11, now).ok).toBe(false);
    expect(validateSlot("2027-01-01", 9, now).ok).toBe(false);
    expect(validateSlot("2026-02-31", 9, now).ok).toBe(false);
    expect(validateSlot("2026-12-18", 24, now).ok).toBe(false);
    expect(validateSlot("2026-12-18", "9", now).ok).toBe(false);
  });

  it("maps an IST wall-clock hour to the right instant", () => {
    expect(new Date(slotInstantMs("2026-12-18", 0)!).toISOString()).toBe("2026-12-17T18:30:00.000Z");
  });
});
