
import { redirect } from "next/navigation";
import { getCurrentProfile, dashboardRoutes } from "@/lib/auth";

export default async function DashboardRedirect() {
  const { role } = await getCurrentProfile();

  redirect(dashboardRoutes[role]);
}
