
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export type UserRole =
  | "transport_company"
  | "security_guard"
  | "loading_operator"
  | "manager";

export const dashboardRoutes: Record<UserRole, string> = {
  transport_company: "/company/dashboard",
  security_guard: "/guard/dashboard",
  loading_operator: "/operator/dashboard",
  manager: "/manager/dashboard",
};

export async function getCurrentProfile() {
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
    .select("id, full_name, role")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    throw new Error("Unable to load your user profile.");
  }

  const role = profile.role;

  if (
    typeof role !== "string" ||
    !Object.prototype.hasOwnProperty.call(dashboardRoutes, role)
  ) {
    throw new Error("Your account has an invalid role.");
  }

  return {
    user,
    profile,
    role: role as UserRole,
  };
}

export async function requireRole(requiredRole: UserRole) {
  const result = await getCurrentProfile();

  if (result.role !== requiredRole) {
    redirect(dashboardRoutes[result.role]);
  }

  return result;
}
