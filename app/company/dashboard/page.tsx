import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { fetchCompanyOverview, type CompanyOverview } from "@/lib/queries/company";
import { PageShell } from "@/components/page-shell";
import { CompanyOverviewTiles } from "./company-overview";

export const instant = false;

export default async function CompanyDashboard() {
  const { user, profile } = await requireRole("transport_company");
  const supabase = await createClient();

  let initial: CompanyOverview = { approved: !!profile.approved_at, trucks: 0, upcoming: 0, inside: 0, noShows: 0 };
  let fresh = true;
  try {
    initial = await fetchCompanyOverview(supabase, user.id);
  } catch (error) {
    console.error("[company] overview load failed", error);
    fresh = false;
  }

  const links = [
    { href: "/company/trucks", title: "Trucks", text: "Register trucks and update driver details." },
    { href: "/company/bookings", title: "Book a slot", text: "Book an arrival slot and get the truck's gate pass." },
    { href: "/company/bookings", title: "Gate passes", text: "See pass status, cancel a booking or reissue a pass." },
  ];

  return (
    <PageShell
      role="transport_company"
      current="/company/dashboard"
      title={`Welcome${profile.full_name ? `, ${profile.full_name}` : ""}`}
      subtitle="Your trucks, bookings and gate passes."
      name={profile.full_name ?? ""}
      email={user.email ?? ""}
    >
      <CompanyOverviewTiles userId={user.id} initial={initial} fresh={fresh} />
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {links.map((l) => (
          <Link key={l.title} href={l.href} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
            <h2 className="font-semibold">{l.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{l.text}</p>
          </Link>
        ))}
      </div>
    </PageShell>
  );
}
