import { createClient } from "@/lib/supabase/server";
import { type EmailOtpType } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/safe-redirect";

const OTP_TYPES: EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];

function fail(reason: string): never {
  redirect(`/auth/error?reason=${encodeURIComponent(reason)}`);
}

/**
 * Email links land here. Supports both the token-hash email template ({{ .TokenHash }}) and the PKCE
 * "code" redirect. `next` is only ever a same-site path (open-redirect fix).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const typeParam = searchParams.get("type");
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  const supabase = await createClient();

  if (tokenHash && typeParam) {
    if (!OTP_TYPES.includes(typeParam as EmailOtpType)) fail("invalid_link");
    const { error } = await supabase.auth.verifyOtp({ type: typeParam as EmailOtpType, token_hash: tokenHash });
    if (error) {
      console.error("[auth-confirm] verifyOtp failed", error.code ?? error.status);
      fail("link_expired");
    }
    redirect(next);
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      console.error("[auth-confirm] code exchange failed", error.code ?? error.status);
      fail("link_expired");
    }
    redirect(next);
  }

  fail("invalid_link");
}
