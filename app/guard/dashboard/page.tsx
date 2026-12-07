
import { requireRole } from "@/lib/auth";

export default async function GuardDashboard() {
  const { user, profile } = await requireRole("security_guard");

  return (
    <main className="min-h-screen bg-gray-50 p-8">
      <h1 className="text-3xl font-bold text-gray-900">
        Security Guard Dashboard
      </h1>

      <p className="mt-4 text-gray-700">
        Welcome, {profile.full_name || user.email}
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">QR Pass Scanner</h2>
          <p className="mt-2 text-sm text-gray-500">
            Verify digital gate passes.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Truck Entry</h2>
          <p className="mt-2 text-sm text-gray-500">
            Record truck entry at the gate.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Truck Exit</h2>
          <p className="mt-2 text-sm text-gray-500">
            Record completed truck exits.
          </p>
        </div>
      </div>
    </main>
  );
}
