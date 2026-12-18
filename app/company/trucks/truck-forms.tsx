"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Notice } from "@/components/page-shell";
import { registerTruckAction, updateTruckAction, type TruckFormState } from "./actions";

export type TruckRow = {
  id: string;
  registration_number: string;
  truck_type: string;
  driver_name: string;
  driver_phone: string;
  locked: boolean;
};

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-slate-100";
const TYPES = [
  ["FLATBED", "Flatbed"],
  ["TRAILER", "Trailer"],
  ["TIPPER", "Tipper"],
] as const;

export function RegisterTruckForm({ approved }: { approved: boolean }) {
  const [state, action, pending] = useActionState<TruckFormState, FormData>(registerTruckAction, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={action} className="grid gap-4 md:grid-cols-2" aria-describedby="register-status">
      <fieldset disabled={!approved || pending} className="contents">
        <div>
          <label htmlFor="registration_number" className="mb-1 block text-sm font-medium">
            Registration number
          </label>
          <input id="registration_number" name="registration_number" required maxLength={20} placeholder="e.g. AP31AB1234" className={`${field} uppercase`} />
        </div>
        <div>
          <label htmlFor="truck_type" className="mb-1 block text-sm font-medium">
            Truck type
          </label>
          <select id="truck_type" name="truck_type" required defaultValue="" className={field}>
            <option value="">Select truck type</option>
            {TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="driver_name" className="mb-1 block text-sm font-medium">
            Driver name
          </label>
          <input id="driver_name" name="driver_name" required maxLength={100} className={field} />
        </div>
        <div>
          <label htmlFor="driver_phone" className="mb-1 block text-sm font-medium">
            Driver mobile (10 digits)
          </label>
          <input
            id="driver_phone"
            name="driver_phone"
            required
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            pattern="[6-9][0-9]{9}"
            maxLength={10}
            title="10-digit Indian mobile number starting with 6, 7, 8 or 9"
            className={field}
          />
        </div>
        <div className="md:col-span-2">
          <button type="submit" className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
            {pending ? "Registering…" : "Register truck"}
          </button>
        </div>
      </fieldset>
      <div id="register-status" className="md:col-span-2" aria-live="polite">
        {state.error && <Notice kind="error">{state.error}</Notice>}
        {state.success && <Notice kind="success">{state.success}</Notice>}
      </div>
    </form>
  );
}

export function TruckList({ trucks }: { trucks: TruckRow[] }) {
  const [editing, setEditing] = useState<string | null>(null);
  if (trucks.length === 0) return <p className="mt-4 text-sm text-slate-500">No trucks registered yet.</p>;

  return (
    <ul className="mt-4 divide-y">
      {trucks.map((t) =>
        editing === t.id ? (
          <li key={t.id} className="py-4">
            <EditTruckForm truck={t} onClose={() => setEditing(null)} />
          </li>
        ) : (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div>
              <p className="font-semibold">{t.registration_number}</p>
              <p className="text-sm text-slate-600">
                {t.truck_type} · {t.driver_name} · {t.driver_phone}
              </p>
              {t.locked && <p className="text-xs text-slate-500">Has an open booking or is inside the plant: registration and type are locked.</p>}
            </div>
            <button type="button" onClick={() => setEditing(t.id)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50">
              Edit
            </button>
          </li>
        ),
      )}
    </ul>
  );
}

function EditTruckForm({ truck, onClose }: { truck: TruckRow; onClose: () => void }) {
  const [state, action, pending] = useActionState<TruckFormState, FormData>(updateTruckAction, {});
  const prefix = `edit-${truck.id}`;
  return (
    <form action={action} className="grid gap-3 md:grid-cols-2">
      <input type="hidden" name="id" value={truck.id} />
      {/* Disabled inputs are not submitted, so locked identity fields are sent as hidden values. */}
      {truck.locked && (
        <>
          <input type="hidden" name="registration_number" value={truck.registration_number} />
          <input type="hidden" name="truck_type" value={truck.truck_type} />
        </>
      )}
      <div>
        <label htmlFor={`${prefix}-reg`} className="mb-1 block text-sm font-medium">
          Registration number
        </label>
        <input
          id={`${prefix}-reg`}
          name={truck.locked ? undefined : "registration_number"}
          defaultValue={truck.registration_number}
          disabled={truck.locked}
          required
          maxLength={20}
          className={`${field} uppercase`}
        />
      </div>
      <div>
        <label htmlFor={`${prefix}-type`} className="mb-1 block text-sm font-medium">
          Truck type
        </label>
        <select id={`${prefix}-type`} name={truck.locked ? undefined : "truck_type"} defaultValue={truck.truck_type} disabled={truck.locked} className={field}>
          {TYPES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor={`${prefix}-driver`} className="mb-1 block text-sm font-medium">
          Driver name
        </label>
        <input id={`${prefix}-driver`} name="driver_name" defaultValue={truck.driver_name} required maxLength={100} className={field} />
      </div>
      <div>
        <label htmlFor={`${prefix}-phone`} className="mb-1 block text-sm font-medium">
          Driver mobile
        </label>
        <input id={`${prefix}-phone`} name="driver_phone" defaultValue={truck.driver_phone} required type="tel" maxLength={20} className={field} />
      </div>
      <div className="flex gap-2 md:col-span-2">
        <button type="submit" disabled={pending} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {pending ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onClose} disabled={pending} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
          Close
        </button>
      </div>
      <div className="md:col-span-2" aria-live="polite">
        {state.error && <Notice kind="error">{state.error}</Notice>}
        {state.success && <Notice kind="success">{state.success}</Notice>}
      </div>
    </form>
  );
}
