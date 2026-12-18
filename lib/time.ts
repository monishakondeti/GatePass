// Display helpers. The plant works in Indian Standard Time; every timestamp is shown in IST no matter
// where the server or browser runs.

const DATE_TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function parse(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatIstDateTime(value: string | number | Date | null | undefined): string {
  const date = parse(value);
  return date ? `${DATE_TIME.format(date)} IST` : "-";
}

export function formatIstTime(value: string | number | Date | null | undefined): string {
  const date = parse(value);
  return date ? `${TIME.format(date)} IST` : "-";
}

/** "1 h 05 min", "12 min", "under 1 min" */
export function formatDuration(fromIso: string | null | undefined, nowMs: number): string {
  const from = parse(fromIso);
  if (!from) return "-";
  const minutes = Math.max(0, Math.floor((nowMs - from.getTime()) / 60000));
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, "0")} min`;
}
