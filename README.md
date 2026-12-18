# GatePass — Digital Gate Pass & Truck Queue Management

Industrial yard-management web app (inspired by the Vizag Steel Plant gate workflow). Transport companies book arrival slots and receive a QR gate pass; security guards verify passes and record entry and exit; trucks are queued and assigned to compatible loading bays automatically; loading operators start and complete loading; managers watch the whole yard live and handle exceptions.

Stack: Next.js 16 (App Router, Cache Components, `proxy.ts`), React 19, TypeScript, Tailwind CSS, Supabase (Postgres 17, Auth, Row Level Security, Realtime, pg_cron).

## Roles and workflow

| Role | Screen | What they do |
|---|---|---|
| Transport company | `/company/*` | Sign up (a manager must approve the company), register trucks, edit driver details, book a 1-hour slot (max 3 trucks per slot, up to 14 days ahead), get a one-time QR gate pass, cancel or reissue it. |
| Security guard | `/guard/dashboard` | Scan the QR (camera or typed token). The database checks it, records the entry once and assigns a bay or queue place. See every truck inside, search by registration, record exit for trucks that may leave. |
| Loading operator | `/operator/dashboard` | Live list of trucks at bays, waiting queue and bays; start and complete loading. |
| Manager | `/manager/dashboard` | Live yard figures, bay maintenance on/off, approve an exit without loading (with a reason), approve new companies, audit log of operational events, re-run allocation if ever needed. |

### Business rules (decisions D1–D8, enforced in the database)

* **D1** A truck may leave only after loading is complete, or after a manager approves an exit without loading (reason required). An unstarted bay assignment is cancelled and its bay freed.
* **D2** A pass is accepted from 60 minutes before the slot to 4 hours after it. Earlier scans are refused with the opening time and the pass stays valid.
* **D3** The guard records exits from the "Trucks inside" list (with registration search).
* **D4** Companies self-register but must be approved by a manager before registering trucks or booking.
* **D5** Bays are allocated automatically, first come first served, to the first free bay that accepts the truck type. Managers can put a free bay into maintenance.
* **D6** Slot capacity counts every non-cancelled booking (3 per slot).
* **D7** Registration number and truck type cannot change while the truck has an open booking or is inside the plant. Driver name and phone can always change.
* **D8** An hourly job (pg_cron, minute 7) marks bookings whose pass expired unused as NO_SHOW and their passes as EXPIRED.

Every state change goes through a `SECURITY DEFINER` database function that re-checks the caller's role, locks rows in a fixed order and writes an entry to the append-only `operational_events` audit table. The UI never writes workflow tables directly.

### Live updates

Each live screen subscribes to Supabase Realtime `postgres_changes` on the tables it shows (RLS filters events per user). An event never patches the screen directly. It triggers a debounced re-query of the database, which stays the source of truth. The screen also re-queries on every (re)subscription, when the tab becomes visible and when the browser comes back online, so missed events are reconciled. Out-of-order responses are discarded. The "Live" badge shows only while the channel is actually subscribed, and the time shown is when the data was last confirmed by a query. Engine: `lib/realtime/live-sync.ts` (unit-tested), hook: `lib/realtime/use-live-data.ts`.

## Local development

```bash
cp .env.example .env.local     # fill in the project URL and publishable key
npm ci
npm run dev                    # http://localhost:3000
```

Checks:

```bash
npm run typecheck   # tsc --noEmit
npm run lint        # eslint (flat config, eslint-config-next 16)
npm test            # vitest unit tests (tests/unit)
npm run build
```

Database material lives beside the app: `supabase/migrations` (already applied to the live project — do not re-run), `supabase/rollback`, `tests/db` (Python suite for a local PostgreSQL mirror), `tests/live` (rolled-back SQL checks for the live project) and `evidence/` (test output and schema exports).

## Project layout

```
app/                    routes (role dashboards, auth, account)
  */actions.ts          server actions; each re-checks the role, then calls one RPC
components/             shared UI (page shell, live status badge, QR scanner, auth forms)
lib/auth.ts             session + profile lookup, role gate
lib/errors.ts           maps database errors to safe user messages (no SQL details leak)
lib/realtime/           LiveSync engine, Supabase channel adapter, React hook
lib/queries/            typed read queries per screen
lib/domain/status.ts    status labels and display rules
lib/database.types.ts   generated from the live schema
```

## Deployment

See `DEPLOYMENT.md` for the full checklist (Supabase Auth settings, redirect URLs, environment variables, migrations, rollback, monitoring).

## Not included

There is no hardware integration: no GPS, RFID, ANPR camera, weighbridge or boom-barrier control. Gate entry is confirmed by a guard scanning the QR code with a phone or tablet camera.
