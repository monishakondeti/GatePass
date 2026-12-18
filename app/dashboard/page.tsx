
import { redirect } from "next/navigation";
import { getCurrentProfile, dashboardRoutes } from "@/lib/auth";

// This page reads the signed-in user, so it renders per request (documented Next.js 16 opt-out).
export const instant = false;

export default async function DashboardRedirect() {
  const { role } = await getCurrentProfile();

  redirect(dashboardRoutes[role]);
}
