
import { requireRole } from "@/lib/auth";

export default async function ManagerDashboard() {
  const { user, profile } = await requireRole("manager");

  return (
    <main className="min-h-screen bg-gray-50 p-8">
      <h1 className="text-3xl font-bold text-gray-900">
        Manager Dashboard
      </h1>

      <p className="mt-4 text-gray-700">
        Welcome, {profile.full_name || user.email}
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Operations Overview</h2>
          <p className="mt-2 text-sm text-gray-500">
            Monitor overall plant operations.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Queue Monitoring</h2>
          <p className="mt-2 text-sm text-gray-500">
            Monitor truck queue status.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Reports</h2>
          <p className="mt-2 text-sm text-gray-500">
            Review operational reports.
          </p>
        </div>
      </div>
    </main>
  );
}
