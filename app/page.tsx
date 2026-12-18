import { redirect } from "next/navigation";

export const instant = false;

// "/" has no content of its own. /dashboard sends signed-in users to the dashboard for their role,
// and the proxy sends signed-out visitors to the login page.
export default function Home() {
  redirect("/dashboard");
}