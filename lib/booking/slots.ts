// Booking-slot helpers. The plant works in Indian Standard Time (IST, UTC+05:30, no daylight saving).
// Slots are whole hours, in the future, and at most 14 days ahead - the same rules the database
// function create_booking_with_pass enforces. The database remains the final authority.

const IST_OFFSET_MS = 330 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const MAX_BOOKING_DAYS = 14;

export type SlotDay = {
  /** Calendar date in IST, "YYYY-MM-DD". */
  date: string;
  /** Human label, e.g. "Today - Sun, 6 Dec 2026". */
  label: string;
  /** Bookable start hours (0-23) on that date, IST. */
  hours: number[];
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The instant (ms since epoch) when the given IST date and hour starts, or null if invalid. */
export function slotInstantMs(date: string, hour: number): number | null {
  const match = DATE_RE.exec(date);
  if (!match || !Number.isInteger(hour) || hour < 0 || hour > 23) return null;

  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const utcMidnight = Date.UTC(y, m - 1, d);
  const check = new Date(utcMidnight);
  // Reject impossible dates such as 2026-02-31.
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return utcMidnight - IST_OFFSET_MS + hour * HOUR_MS;
}

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

export function hourLabel(hour: number) {
  return `${pad2(hour)}:00 - ${pad2((hour + 1) % 24)}:00`;
}

/** Days and hours that can currently be booked, computed in IST. */
export function getSlotDays(now: Date): SlotDay[] {
  const nowMs = now.getTime();
  const istNow = new Date(nowMs + IST_OFFSET_MS);
  const todayShiftedMs = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth(),
    istNow.getUTCDate(),
  );

  const formatter = new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC", // the shifted value already represents IST wall-clock time
  });

  const days: SlotDay[] = [];
  for (let i = 0; i <= MAX_BOOKING_DAYS; i++) {
    const dayShiftedMs = todayShiftedMs + i * DAY_MS;
    const date = new Date(dayShiftedMs).toISOString().slice(0, 10);

    const hours: number[] = [];
    for (let h = 0; h < 24; h++) {
      const instant = dayShiftedMs - IST_OFFSET_MS + h * HOUR_MS;
      if (instant > nowMs && instant <= nowMs + MAX_BOOKING_DAYS * DAY_MS) hours.push(h);
    }
    if (hours.length === 0) continue;

    const prefix = i === 0 ? "Today - " : i === 1 ? "Tomorrow - " : "";
    days.push({ date, label: prefix + formatter.format(new Date(dayShiftedMs)), hours });
  }
  return days;
}

export type SlotValidation =
  | { ok: true; iso: string }
  | { ok: false; message: string };

/** Validates a slot chosen by the user and builds the timestamp sent to the database. */
export function validateSlot(date: unknown, hour: unknown, now: Date): SlotValidation {
  if (typeof date !== "string" || typeof hour !== "number") {
    return { ok: false, message: "Please choose a date and an hour." };
  }
  const instant = slotInstantMs(date, hour);
  if (instant === null) {
    return { ok: false, message: "That date or hour is not valid." };
  }
  if (instant <= now.getTime()) {
    return { ok: false, message: "The slot must be in the future." };
  }
  if (instant > now.getTime() + MAX_BOOKING_DAYS * DAY_MS) {
    return { ok: false, message: `Slots can be booked at most ${MAX_BOOKING_DAYS} days ahead.` };
  }
  // Explicit IST offset so the database never has to guess the timezone.
  return { ok: true, iso: `${date}T${pad2(hour)}:00:00+05:30` };
}
