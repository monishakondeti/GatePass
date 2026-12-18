import Link from "next/link";
import { getCurrentProfile } from "@/lib/auth";
import { AccountMenu } from "@/components/account-menu";

export const instant = false;

export default async function SettingsPage() {
  const { user, profile, role } = await getCurrentProfile();
  return <main className="min-h-screen bg-gray-50 p-5 sm:p-8"><div className="mx-auto max-w-3xl">
    <header className="flex items-center justify-between gap-4"><Link href="/dashboard" className="text-sm text-blue-700 hover:underline">← Dashboard</Link><AccountMenu name={profile.full_name || ""} email={user.email || ""} role={role}/></header>
    <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm"><h1 className="text-2xl font-bold">Settings</h1><p className="mt-1 text-sm text-gray-500">Account and security options.</p>
      <div className="mt-6 divide-y"><div className="py-4"><h2 className="font-semibold">Account</h2><p className="mt-1 text-sm text-gray-600">Signed in as {user.email}</p></div><div className="py-4"><h2 className="font-semibold">Password and security</h2><Link className="mt-1 inline-block text-sm text-blue-700 hover:underline" href="/auth/forgot-password">Reset password</Link></div><div className="py-4"><h2 className="font-semibold">Appearance</h2><p className="mt-1 text-sm text-gray-600">Appearance preferences are not yet configurable here.</p></div><div className="py-4"><h2 className="font-semibold">About GatePass</h2><p className="mt-1 text-sm text-gray-600">Digital vehicle gate-pass and loading coordination.</p></div></div>
    </section></div></main>;
}
