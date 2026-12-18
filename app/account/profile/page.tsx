import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth";
import { AccountMenu } from "@/components/account-menu";

export const instant = false;

export default async function ProfilePage() {
  const { user, profile, role } = await getCurrentProfile();
  return <main className="min-h-screen bg-gray-50 p-5 sm:p-8"><div className="mx-auto max-w-3xl">
    <header className="flex items-center justify-between gap-4"><Link href={"/dashboard"} className="text-sm text-blue-700 hover:underline">← Dashboard</Link><AccountMenu name={profile.full_name || ""} email={user.email || ""} role={role}/></header>
    <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm"><h1 className="text-2xl font-bold">My Profile</h1><p className="mt-1 text-sm text-gray-500">Account information currently available in GatePass.</p>
      <dl className="mt-6 grid gap-4 sm:grid-cols-2"><div><dt className="text-xs font-semibold uppercase text-gray-500">Full name</dt><dd className="mt-1">{profile.full_name || "Not provided"}</dd></div><div><dt className="text-xs font-semibold uppercase text-gray-500">Email</dt><dd className="mt-1 break-all">{user.email || "Not available"}</dd></div><div><dt className="text-xs font-semibold uppercase text-gray-500">Role</dt><dd className="mt-1 capitalize">{role.replaceAll("_", " ")}</dd></div></dl>
    </section></div></main>;
}
