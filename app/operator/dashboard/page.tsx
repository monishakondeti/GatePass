
import { requireRole } from "@/lib/auth";

export default async function OperatorDashboard() {
  const { user, profile } = await requireRole("loading_operator");

  return (
    <main className="min-h-screen bg-gray-50 p-8">
      <h1 className="text-3xl font-bold text-gray-900">
        Loading Operator Dashboard
      </h1>

      <p className="mt-4 text-gray-700">
        Welcome, {profile.full_name || user.email}
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Waiting Queue</h2>
          <p className="mt-2 text-sm text-gray-500">
            View trucks waiting for loading.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Loading Bays</h2>
          <p className="mt-2 text-sm text-gray-500">
            View assigned loading bays.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Loading Operations</h2>
          <p className="mt-2 text-sm text-gray-500">
            Start and complete loading operations.
          </p>
        </div>
      </div>
    </main>
  );
}
