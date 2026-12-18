# GatePass Day 1 implementation notes

This package contains the original Phase A/B application plus the Day 1 application-side additions.

## Added
- QR generation for the one-time raw token shown after booking or pass reissue (`qrcode`).
- Print control for the displayed gate pass.
- Camera QR scanning and manual token fallback in the security guard dashboard (`html5-qrcode`).
- Authenticated server action calling the existing `scan_gate_pass(p_token)` RPC.
- Shared account menu on all four role dashboards, with Profile, Settings, Logout and Switch Account (sign-out then login).
- Profile and Settings pages based only on fields already selected from `profiles` and Supabase Auth.
- Operator waiting-queue view reading the existing `v_waiting_queue` view and subscribing to changes on existing `gate_entries`, `truck_assignments` and `bookings` tables.

## Important setup
The build environment used to prepare this ZIP could not reach the npm registry, so the dependency lockfile could not be regenerated and automated TypeScript/lint/build checks could not be run here. In the extracted project folder, run:

```bash
npm install
npm run build
```

The package manifest includes `qrcode`, `@types/qrcode`, and `html5-qrcode`.

## Supabase verification still required
The source ZIP did not include SQL definitions. The app-side scanner calls the existing `scan_gate_pass` RPC with `p_token`. Confirm its actual return contract and that it records a gate entry exactly once. The operator queue reads `v_waiting_queue`; Realtime delivery requires the relevant source tables to be enabled in the Supabase Realtime publication and permitted by RLS. No database schema, function, policy, or grant was changed by this package.

The scanner deliberately does not claim that a truck is queued or that entry has been recorded merely because a QR image was decoded. Verify the actual RPC behavior and records in the live Supabase project before operational use.
