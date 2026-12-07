
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export const instant = false;

async function registerTruck(formData: FormData) {
  "use server";

  const { user } = await requireRole("transport_company");
  const supabase = await createClient();

  const registration_number = String(
    formData.get("registration_number") || ""
  ).trim().toUpperCase();

  const truck_type = String(formData.get("truck_type") || "");
  const driver_name = String(formData.get("driver_name") || "").trim();
  const driver_phone = String(formData.get("driver_phone") || "").trim();

  if (!registration_number || !driver_name || !driver_phone) {
    throw new Error("Please fill in all fields.");
  }

  if (!["FLATBED", "TRAILER", "TIPPER"].includes(truck_type)) {
    throw new Error("Invalid truck type.");
  }

  const { error } = await supabase.from("trucks").insert({
    registration_number,
    truck_type,
    driver_name,
    driver_phone,
    transport_company_id: user.id,
  });

  if (error) {
  if (error.code === "23505") {
    throw new Error(
      "This truck registration number already exists. Please enter a different number."
    );
  }

  throw new Error(error.message);
}

  revalidatePath("/company/trucks");
}

export default async function TrucksPage() {
  const { user } = await requireRole("transport_company");
  const supabase = await createClient();

  const { data: trucks, error } = await supabase
    .from("trucks")
    .select("id, registration_number, truck_type, driver_name, driver_phone")
    .eq("transport_company_id", user.id);

  return (
    <main className="min-h-screen bg-gray-50 p-8 text-gray-900">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-3xl font-bold text-gray-900">
          Truck Management
        </h1>

        <p className="mt-2 text-gray-600">
          Register and manage your trucks.
        </p>

        <section className="mt-8 rounded-xl bg-white p-6 shadow">
          <h2 className="text-xl font-semibold">Register a New Truck</h2>

          <form action={registerTruck} className="mt-5 grid gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium">
                Registration Number
              </label>
              <input
                name="registration_number"
                required
                placeholder="Example: AP31AB1234"
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Truck Type
              </label>
              <select
                name="truck_type"
                required
                className="w-full rounded-lg border p-3"
              >
                <option value="">Select truck type</option>
                <option value="FLATBED">Flatbed</option>
                <option value="TRAILER">Trailer</option>
                <option value="TIPPER">Tipper</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Driver Name
              </label>
              <input
                name="driver_name"
                required
                placeholder="Enter driver name"
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div>
              <label className="mb-1 block text-sm font-medium">
                Driver Phone
              </label>
              <input
                name="driver_phone"
                required
                type="tel"
                placeholder="Enter driver phone"
                className="w-full rounded-lg border p-3"
              />
            </div>

            <div className="md:col-span-2">
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-6 py-3 font-semibold text-white hover:bg-blue-700"
              >
                Register Truck
              </button>
            </div>
          </form>
        </section>

        <section className="mt-8 rounded-xl bg-white p-6 shadow">
          <h2 className="text-xl font-semibold">My Trucks</h2>

          {error ? (
            <p className="mt-4 text-red-600">{error.message}</p>
          ) : trucks && trucks.length > 0 ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-gray-600">
                    <th className="p-3">Registration</th>
                    <th className="p-3">Type</th>
                    <th className="p-3">Driver</th>
                    <th className="p-3">Phone</th>
                  </tr>
                </thead>
                <tbody>
                  {trucks.map((truck) => (
                    <tr key={truck.id} className="border-b">
                      <td className="p-3 font-medium">
                        {truck.registration_number}
                      </td>
                      <td className="p-3">{truck.truck_type}</td>
                      <td className="p-3">{truck.driver_name}</td>
                      <td className="p-3">{truck.driver_phone}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-gray-500">
              No trucks registered yet.
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
