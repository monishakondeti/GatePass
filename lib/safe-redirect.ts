const BASE = "http://gatepass.invalid";

/**
 * Returns a same-site path for post-login/confirmation redirects, or the fallback.
 * Rejects absolute URLs, protocol-relative URLs (//host), backslash tricks (/\host),
 * control characters and anything that resolves to another origin.
 */
export function safeNextPath(value: string | null | undefined, fallback = "/dashboard"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  try {
    const url = new URL(value, BASE);
    if (url.origin !== BASE) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
