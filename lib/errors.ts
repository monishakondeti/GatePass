export type DbError = { code?: string | null; message?: string | null; details?: string | null } | null | undefined;

/**
 * Messages our own database functions raise on purpose. They are written for users and are safe to show.
 * Anything else (constraint names, SQL, internal details) is logged on the server and replaced.
 */
const SAFE_PERMISSION_PREFIXES = ["Only ", "Your company account is awaiting manager approval"];

export type ErrorContext = {
  /** Shown for anything unexpected. */
  fallback: string;
  /** Overrides for specific SQLSTATE codes, e.g. { "23505": "That registration number is already registered." } */
  byCode?: Record<string, string>;
  /** Tag for server logs. */
  scope?: string;
};

export function safeDbMessage(error: DbError, context: ErrorContext): string {
  if (!error) return context.fallback;
  const code = error.code ?? "";
  const message = typeof error.message === "string" ? error.message.trim() : "";

  if (context.byCode?.[code]) return context.byCode[code];

  if (code === "42501") {
    if (SAFE_PERMISSION_PREFIXES.some((p) => message.startsWith(p)) && message.length <= 200) return message;
    return "You do not have permission to do this.";
  }
  if (code === "P0001" && message && message.length <= 200) return message;
  if (code === "23505") return "This record already exists.";
  if (code === "23503") return "This item is still linked to other records and cannot be changed this way.";
  if (code === "23514" || code === "22P02" || code === "22007") return "Some of the details entered are not valid.";

  console.error(`[${context.scope ?? "db"}] unexpected database error`, code, message);
  return context.fallback;
}
