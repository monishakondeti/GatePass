import Link from "next/link";
import { AccountMenu } from "@/components/account-menu";
import type { UserRole } from "@/lib/auth";
import { statusLabel } from "@/lib/domain/status";

const NAV: Record<UserRole, { href: string; label: string }[]> = {
  transport_company: [
    { href: "/company/dashboard", label: "Overview" },
    { href: "/company/trucks", label: "Trucks" },
    { href: "/company/bookings", label: "Bookings" },
  ],
  security_guard: [{ href: "/guard/dashboard", label: "Gate" }],
  loading_operator: [{ href: "/operator/dashboard", label: "Loading" }],
  manager: [{ href: "/manager/dashboard", label: "Operations" }],
};

const ROLE_TITLES: Record<UserRole, string> = {
  transport_company: "Transport company",
  security_guard: "Security gate",
  loading_operator: "Loading operations",
  manager: "Plant manager",
};

export function PageShell({
  role,
  current,
  title,
  subtitle,
  name,
  email,
  children,
}: {
  role: UserRole;
  current: string;
  title: string;
  subtitle?: string;
  name: string;
  email: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-base font-bold tracking-tight">
              GatePass <span className="font-normal text-slate-500">· {ROLE_TITLES[role]}</span>
            </span>
            <nav aria-label="Main" className="flex gap-1 text-sm">
              {NAV[role].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={item.href === current ? "page" : undefined}
                  className={`rounded-md px-3 py-1.5 ${
                    item.href === current ? "bg-slate-900 font-semibold text-white" : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>
          <AccountMenu name={name} email={email} role={role} />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-bold sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
        <div className="mt-6">{children}</div>
      </main>
    </div>
  );
}

export function Notice({ kind, children }: { kind: "error" | "success" | "info" | "warning"; children: React.ReactNode }) {
  const styles = {
    error: "border-red-300 bg-red-50 text-red-900",
    success: "border-emerald-300 bg-emerald-50 text-emerald-900",
    info: "border-blue-200 bg-blue-50 text-blue-900",
    warning: "border-amber-300 bg-amber-50 text-amber-900",
  }[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}

export function StatusPill({ status, label }: { status: string | null; label?: string }) {
  const styles: Record<string, string> = {
    BOOKED: "bg-blue-100 text-blue-800",
    COMPLETED: "bg-emerald-100 text-emerald-800",
    CANCELLED: "bg-slate-200 text-slate-700",
    NO_SHOW: "bg-orange-100 text-orange-800",
    ACTIVE: "bg-emerald-100 text-emerald-800",
    USED: "bg-slate-200 text-slate-700",
    EXPIRED: "bg-amber-100 text-amber-800",
    AVAILABLE: "bg-emerald-100 text-emerald-800",
    OCCUPIED: "bg-blue-100 text-blue-800",
    MAINTENANCE: "bg-amber-100 text-amber-900",
    ASSIGNED: "bg-indigo-100 text-indigo-800",
    LOADING: "bg-blue-100 text-blue-800",
    WAITING: "bg-slate-200 text-slate-800",
    READY_TO_EXIT: "bg-emerald-100 text-emerald-800",
    EXIT_APPROVED: "bg-purple-100 text-purple-800",
  };
  if (!status) return <span className="text-xs text-slate-400">-</span>;
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${styles[status] ?? "bg-slate-100 text-slate-700"}`}>
      {label ?? statusLabel(status)}
    </span>
  );
}
