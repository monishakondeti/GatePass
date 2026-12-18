import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type UserRole = "transport_company" | "security_guard" | "loading_operator" | "manager";

export const dashboardRoutes: Record<UserRole, string> = {
  transport_company: "/company/dashboard",
  security_guard: "/guard/dashboard",
  loading_operator: "/operator/dashboard",
  manager: "/manager/dashboard",
};

export const ACCOUNT_NOT_READY_PATH = "/account/not-set-up";

export type Profile = {
  id: string;
  full_name: string | null;
  role: UserRole;
  approved_at: string | null;
};

function isRole(value: unknown): value is UserRole {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(dashboardRoutes, value);
}

/**
 * The signed-in user and their profile. Cached for the duration of one request, so a page and the
 * components it renders share a single Auth + profile lookup. Redirects (throws) when signed out, or
 * to the "account not set up" page when the profile row is missing or has an unknown role.
 */
export const getCurrentProfile = cache(async () => {
  const supabase = await createClient();

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    redirect("/auth/login");
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, role, approved_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error("[auth] profile lookup failed", profileError.code, profileError.message);
    throw new Error("Unable to load your user profile.");
  }

  if (!profile || !isRole(profile.role)) {
    redirect(ACCOUNT_NOT_READY_PATH);
  }

  return {
    user,
    profile: { ...profile, role: profile.role } as Profile,
    role: profile.role as UserRole,
  };
});

/** Server-side role gate for pages and server actions. Hiding a link is never the only check:
 * every RPC re-checks the role in the database as well. */
export async function requireRole(requiredRole: UserRole) {
  const result = await getCurrentProfile();

  if (result.role !== requiredRole) {
    redirect(dashboardRoutes[result.role]);
  }

  return result;
}
