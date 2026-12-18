# GatePass — Deployment, Rollback and Monitoring

Live Supabase project: `ibzqlinbyswhcyokxeit` ("GatePass"). The four database migrations below are **already applied** to it (recorded in its migration history on 2026-12-17). In this repository the Next.js application is at the repository root (`package.json`, `app/`, `components/`, `lib/`); `supabase/`, `tests/db`, `tests/live` and `evidence/` hold the database migrations, database tests and test evidence. The app has **not** been deployed.

## 1. Before deploying the app

1. **Supabase Auth settings** (Dashboard → Authentication). These can't be checked or changed from this environment.
   * URL Configuration → **Site URL**: your production URL, e.g. `https://gatepass.example.com`.
   * URL Configuration → **Redirect URLs**: add `https://<your-domain>/auth/confirm` (and `http://localhost:3000/auth/confirm` for development). Sign-up confirmation and password-reset emails now return through `/auth/confirm`, which accepts only same-site `next` paths.
   * Attack Protection → turn on **leaked password protection** (flagged by the Supabase security advisor).
   * Decide whether **email confirmation** stays on (recommended). New sign-ups get the `transport_company` role and stay unapproved until a manager approves them (D4).
2. **Environment variables** on the host (e.g. Vercel → Project → Settings → Environment Variables):
   * `NEXT_PUBLIC_SUPABASE_URL`
   * `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

   Only these two are needed. Never add the service-role key to the app.
3. **Staff accounts.** Roles are stored in `profiles.role`. Guards, operators and managers must be given their role by an administrator in the database (the app has no role-escalation path by design).

## 2. Deploying the app

```bash
npm ci
npm run typecheck && npm run lint && npm test && npm run build
```

On Vercel, import the repository with the **Root Directory left at the repository root** and the Next.js framework preset; Vercel runs `npm run build`. The `supabase/`, `tests/` and `evidence/` folders are not used by the build. Files intentionally deleted from the old source: `app/protected/*`, `components/tutorial/*`, and the starter-template components (`hero`, `deploy-button`, `next-logo`, `supabase-logo`, `env-var-warning`, `theme-switcher`, `auth-button`, `logout-button`), plus the old `manager-live-refresh`, `live-waiting-queue`, `operator-workflow`, `truck-exit-panel` and `status-badge` components. They are removed on this branch.

### Order matters
The database is already on the new rules. The **old** app version still works for reading, but some of its actions now get different answers (e.g. the operator's "allocate" button is refused because allocation is manager-only and automatic; exits without loading are refused until approved). Deploy the new app soon after reviewing this guide.

Do **not** run the migrations or rollback scripts again on the live project: its migration history already lists all four versions.

## 3. Smoke test after deploying (needs real accounts, so it can't be done here)

Use one account per role and **synthetic test trucks** (e.g. registration `TEST0001`), then cancel or complete them:

1. Company: sign up → see "awaiting approval" → manager approves → company page updates by itself → register truck → book a slot in the next hour → QR shown.
2. Guard: scan the QR earlier than 60 min before the slot → "Too early"; within the window → "Entry recorded" plus bay or queue position. Scan again → "already used".
3. Operator: the truck appears at its bay without a page reload → Start → Complete.
4. Guard: the truck shows "Ready to exit" → Record exit.
5. Manager: figures, bays and activity log update live during steps 1–4. Put a free bay into maintenance and back. Approve an exit without loading for a waiting truck.
6. Realtime recovery: with a dashboard open, turn the network off for 30 s → badge shows Offline/Reconnecting → turn it back on → badge returns to Live and the data matches a manual reload.

## 4. Migrations (already applied to the live project)

| Version | File | Purpose |
|---|---|---|
| 20261217173631 | `operational_events.sql` | Append-only audit table, manager-only read, internal writer |
| 20261217173654 | `rule_columns.sql` | Approval, exit-exception and assignment-cancel columns; NO_SHOW / CANCELLED statuses; indexes; Realtime for `profiles` |
| 20261217175606 | `workflow_rpcs.sql` | All workflow functions with D1–D7, lock ordering, audit logging; new views and RPCs |
| 20261217175847 | `no_show_job.sql` | pg_cron + hourly NO_SHOW / EXPIRED job (D8) |

For a **new** environment, apply them in this order (`supabase db push`, or paste each file into the SQL editor). Each file runs in a single transaction.

## 5. Rollback

Rollback scripts are in `supabase/rollback/`. Run them in **reverse** order (175847 → 175606 → 173654 → 173631). In local testing the full rollback restored the original schema exactly.

* `175847.down.sql` unschedules the job and restores booking/pass statuses changed by it (using the audit log).
* `173654.down.sql` refuses to run while any booking is NO_SHOW or any assignment is CANCELLED, so it never silently loses data. Resolve those rows first.
* Rolling back the database without also redeploying the **old** app leaves the new app calling functions that no longer exist. Roll back both together.

A full copy of every table as of 2026-12-17, before any change, is in the schema `gatepass_backup_20261217` (not reachable through the API). Drop it only after you have accepted the release: `drop schema gatepass_backup_20261217 cascade;`. That is irreversible, so it was left for you to do.

## 6. Monitoring

* **No-show job:**
  ```sql
  select status, return_message, start_time from cron.job_run_details d
  join cron.job j using (jobid) where j.jobname = 'gatepass-expire-no-shows'
  order by start_time desc limit 24;
  ```
* **Audit trail:** the manager dashboard's activity feed, or `select * from operational_events order by occurred_at desc`.
* **Supabase advisors** (Dashboard → Advisors) after any schema change. Expected remaining warnings: "authenticated can execute SECURITY DEFINER function" (intended: each function checks the role itself) and the leaked-password setting until you enable it.
* **Server logs:** server actions log unexpected database errors with a `[scope]` tag (`[gate-scan]`, `[manager-exit]`, …) and never return raw SQL errors to users.
