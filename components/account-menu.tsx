"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export function AccountMenu({ name, email, role }: { name: string; email: string; role: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  async function signOut() {
    setBusy(true);
    setError("");
    const supabase = createClient();
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError("Unable to sign out. Please try again.");
      setBusy(false);
      return;
    }
    router.replace("/auth/login");
    router.refresh();
  }

  const display = name || email || "Account";

  return (
    <div className="relative" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={menuId}
        className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
      >
        <span className="grid h-8 w-8 place-items-center rounded-full bg-blue-100 font-semibold text-blue-800" aria-hidden="true">
          {display.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden max-w-40 truncate sm:inline">{display}</span>
        <span className="sr-only">Open account menu</span>
      </button>
      {open && (
        <div id={menuId} role="menu" className="absolute right-0 z-50 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl">
          <p className="font-semibold text-slate-900">{name || "Account"}</p>
          <p className="mt-1 break-all text-xs text-slate-500">{email}</p>
          <p className="mt-1 text-xs capitalize text-slate-500">{role.replaceAll("_", " ")}</p>
          <div className="my-3 border-t" />
          <Link role="menuitem" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2 hover:bg-slate-50" href="/account/profile">
            My profile
          </Link>
          <Link role="menuitem" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2 hover:bg-slate-50" href="/account/settings">
            Settings
          </Link>
          <button
            role="menuitem"
            type="button"
            disabled={busy}
            onClick={signOut}
            className="mt-1 w-full rounded-lg px-3 py-2 text-left font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            {busy ? "Signing out…" : "Sign out / switch account"}
          </button>
          {error && (
            <p role="alert" className="mt-2 text-xs text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
