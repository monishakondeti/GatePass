
import { requireRole } from "@/lib/auth";
export const instant = false;
export default async function CompanyDashboard() {
  const { user, profile } = await requireRole("transport_company");

  return (
    <main className="min-h-screen bg-gray-50 p-8">
      <h1 className="text-3xl font-bold text-gray-900">
        Transport Company Dashboard
      </h1>

      <p className="mt-4 text-gray-700">
        Welcome, {profile.full_name || user.email}
      </p>

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Truck Management</h2>
          <p className="mt-2 text-sm text-gray-500">
            Register and manage trucks.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Slot Booking</h2>
          <p className="mt-2 text-sm text-gray-500">
            Book available loading slots.
          </p>
        </div>

        <div className="rounded-xl bg-white p-6 shadow">
          <h2 className="font-semibold">Digital Gate Pass</h2>
          <p className="mt-2 text-sm text-gray-500">
            View and manage gate passes.
          </p>
        </div>
      </div>
    </main>
  );
}
