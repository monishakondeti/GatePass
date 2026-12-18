"""GatePass database test suite.

Runs against a Postgres database that mirrors the live Supabase schema (built from the schema export CSV)
or against a separate Supabase TEST project's direct connection. Never point it at production: every
test creates and deletes its own data.

Each test gets a fresh database cloned from a template (createdb -T), so tests cannot affect each other.

Usage:
    python3 gatepass_db_tests.py --template gp_base [--only R,B,Q,A,E,L,V,AU]

Result kinds:
    PASS / FAIL  - an expected secure or correct behaviour was checked.
    RULE         - records current behaviour for a business rule that is not yet decided.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import psycopg
from psycopg import errors

PGHOST = os.environ.get("PGHOST", "/tmp/pgdata2")
PGPORT = os.environ.get("PGPORT", "5499")
PGUSER = os.environ.get("PGUSER", "postgres")
IST = timezone(timedelta(hours=5, minutes=30))

RESULTS: list[tuple[str, str, str, str]] = []  # (id, kind, title, detail)


def record(tid: str, kind: str, title: str, detail: str = "") -> None:
    RESULTS.append((tid, kind, title, detail))
    print(f"[{kind:4}] {tid:5} {title}" + (f" :: {detail}" if detail else ""), flush=True)


def check(tid: str, title: str, ok: bool, detail: str = "") -> None:
    record(tid, "PASS" if ok else "FAIL", title, detail)


# ----------------------------------------------------------------------------- database plumbing
class Env:
    def __init__(self, template: str, name: str):
        self.template = template
        self.db = f"gpt_{name.lower()}_{uuid.uuid4().hex[:6]}"
        subprocess.run(["createdb", "-h", PGHOST, "-p", PGPORT, "-U", PGUSER, "-T", template, self.db], check=True)
        self.users: dict[str, str] = {}

    def drop(self) -> None:
        subprocess.run(["dropdb", "-h", PGHOST, "-p", PGPORT, "-U", PGUSER, "--force", self.db], check=False)

    def admin(self, autocommit: bool = True) -> psycopg.Connection:
        return psycopg.connect(host=PGHOST, port=PGPORT, user=PGUSER, dbname=self.db, autocommit=autocommit)

    def as_user(self, who: str | None, autocommit: bool = True) -> psycopg.Connection:
        """Connection behaving like a PostgREST request: role authenticated (or anon) with JWT claims."""
        c = self.admin(autocommit=autocommit)
        with c.cursor() as cur:
            if who is None:
                cur.execute("set role anon")
            else:
                uid = self.users[who]
                cur.execute("select set_config('request.jwt.claims', %s, false)",
                            (json.dumps({"sub": uid, "role": "authenticated"}),))
                cur.execute("set role authenticated")
        if not autocommit:
            c.commit()  # settings above are session-level; start clean
        return c

    # -- seed data, written as an administrator (auth.uid() is null, like the SQL editor) --
    def has_column(self, table: str, column: str) -> bool:
        with self.admin() as c:
            return c.execute("select exists (select 1 from information_schema.columns where table_schema='public' and table_name=%s and column_name=%s)",
                             (table, column)).fetchone()[0]

    def has_function(self, name: str) -> bool:
        with self.admin() as c:
            return c.execute("select exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname=%s)", (name,)).fetchone()[0]

    def add_user(self, key: str, role: str | None, meta: dict | None = None, approve: bool = True) -> str:
        uid = str(uuid.uuid4())
        with self.admin() as c:
            c.execute("insert into auth.users (id, email, raw_user_meta_data) values (%s, %s, %s)",
                      (uid, f"{key}@test.local", json.dumps(meta or {})))
            if role:
                c.execute("update public.profiles set role = %s, full_name = %s where id = %s", (role, key, uid))
                if role == "transport_company" and approve and self.has_column("profiles", "approved_at"):
                    c.execute("update public.profiles set approved_at = now() where id = %s", (uid,))
        self.users[key] = uid
        return uid

    def standard_users(self) -> None:
        self.add_user("companyA", "transport_company")
        self.add_user("companyB", "transport_company")
        self.add_user("guard", "security_guard")
        self.add_user("guard2", "security_guard")
        self.add_user("operator", "loading_operator")
        self.add_user("manager", "manager")

    def add_truck(self, owner: str, reg: str, ttype: str = "FLATBED") -> str:
        with self.admin() as c:
            return str(c.execute(
                "insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id)"
                " values (%s,%s,'Driver','9876543210',%s) returning id", (reg, ttype, self.users[owner])).fetchone()[0])

    def add_bay(self, name: str, ttype: str | None, status: str = "AVAILABLE") -> str:
        with self.admin() as c:
            return str(c.execute("insert into public.loading_bays (bay_name, supported_truck_type, status) values (%s,%s,%s) returning id",
                                 (name, ttype, status)).fetchone()[0])

    def book(self, owner: str, truck_id: str, slot: datetime) -> dict:
        with self.as_user(owner) as c:
            row = c.execute("select * from public.create_booking_with_pass(%s, %s)", (truck_id, slot)).fetchone()
        return {"booking": str(row[0]), "pass": str(row[1]), "token": row[2], "expires": row[3]}

    def arrive(self, token: str) -> None:
        """Test helper: move a booking whose slot is still ahead into the D2 arrival window (slot - 60 min <= now),
        as if the truck turned up on time. Expired passes are left alone."""
        import hashlib
        h = hashlib.sha256(token.encode()).hexdigest()
        with self.admin() as c:
            row = c.execute("select b.id, b.booked_slot > now() + interval '60 minutes', gp.expires_at > now() from public.gate_passes gp join public.bookings b on b.id = gp.booking_id where gp.token_hash = %s", (h,)).fetchone()
            if not row or not row[1] or not row[2]:
                return
            for k in (0, 1):
                try:
                    with c.transaction():
                        c.execute("update public.bookings set booked_slot = date_trunc('hour', now()) + make_interval(hours => %s) where id = %s", (k, row[0]))
                        c.execute("update public.gate_passes set expires_at = date_trunc('hour', now()) + make_interval(hours => %s + 4) where booking_id = %s", (k, row[0]))
                    return
                except errors.UniqueViolation:
                    continue

    def scan(self, token: str, guard: str = "guard", arrive: bool = True) -> dict:
        if arrive:
            self.arrive(token)
        with self.as_user(guard) as c:
            cur = c.execute("select * from public.scan_gate_pass(%s)", (token,))
            cols = [d.name for d in cur.description]
            return dict(zip(cols, cur.fetchone()))

    def exit(self, entry_id: str, guard: str = "guard") -> dict:
        with self.as_user(guard) as c:
            cur = c.execute("select * from public.record_truck_exit(%s)", (entry_id,))
            cols = [d.name for d in cur.description]
            return dict(zip(cols, cur.fetchone()))

    def q(self, sql: str, *args):
        with self.admin() as c:
            return c.execute(sql, args).fetchall()


def next_slot(hours_ahead: int = 2) -> datetime:
    now = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    return now + timedelta(hours=hours_ahead)


@contextmanager
def env(template: str, name: str):
    e = Env(template, name)
    try:
        yield e
    finally:
        e.drop()


def sqlstate(fn) -> str | None:
    try:
        fn()
        return None
    except psycopg.Error as ex:
        return ex.sqlstate


def run_parallel(funcs) -> list:
    out = [None] * len(funcs)
    barrier = threading.Barrier(len(funcs))

    def wrap(i, f):
        barrier.wait()
        try:
            out[i] = ("ok", f())
        except psycopg.Error as ex:
            out[i] = ("err", f"{ex.sqlstate}: {str(ex).splitlines()[0]}")

    ts = [threading.Thread(target=wrap, args=(i, f)) for i, f in enumerate(funcs)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    return out


# ============================================================================== R: roles, RLS, grants
def tests_rls(t: str) -> None:
    with env(t, "rls") as e:
        e.standard_users()
        a1 = e.add_truck("companyA", "AP31AA0001", "FLATBED")
        b1 = e.add_truck("companyB", "AP31BB0001", "TIPPER")
        e.add_bay("Bay 1", "FLATBED")
        e.add_bay("Bay 2", None, "MAINTENANCE")
        pa = e.book("companyA", a1, next_slot(2))
        pb = e.book("companyB", b1, next_slot(2))
        e.scan(pa["token"])  # A1 enters and is auto-assigned to Bay 1
        e.scan(pb["token"])  # B1 enters; no compatible bay -> waits in the queue

        tables = ["profiles", "trucks", "bookings", "gate_passes", "loading_bays", "gate_entries", "truck_assignments",
                  "v_waiting_queue", "v_inside_trucks", "operational_events"]

        # R1 anon has no access to any table, view or RPC
        denied = []
        for tb in tables:
            with e.as_user(None) as c:
                if sqlstate(lambda: c.execute(f"select 1 from public.{tb} limit 1").fetchall()) == "42501":
                    denied.append(tb)
        check("R1a", "anon cannot read any table or view", len(denied) == len(tables), f"denied {len(denied)}/{len(tables)}")
        rpcs = {"create_booking_with_pass": f"'{a1}', now()+interval '3 hours'", "scan_gate_pass": "'x'", "record_truck_exit": f"'{uuid.uuid4()}'",
                "cancel_booking": f"'{uuid.uuid4()}'", "reissue_gate_pass": f"'{uuid.uuid4()}'", "allocate_loading_bays": "",
                "start_loading": f"'{uuid.uuid4()}'", "complete_loading": f"'{uuid.uuid4()}'", "dashboard_stats": "",
                "current_app_role": "", "_allocate_bays": "", "is_approved_company": "",
                "approve_company": f"'{uuid.uuid4()}', true", "authorize_exit_without_loading": f"'{uuid.uuid4()}', 'reason text'",
                "set_bay_maintenance": f"'{uuid.uuid4()}', true, null", "expire_stale_passes_and_no_shows": "",
                "_log_event": "'BOOKING_CREATED'"}
        blocked = [r for r, args in rpcs.items() if sqlstate(lambda r=r, args=args: e.as_user(None).execute(f"select public.{r}({args})")) == "42501"]
        check("R1b", "anon cannot execute any RPC", len(blocked) == len(rpcs), f"blocked {len(blocked)}/{len(rpcs)}")

        # R2 company isolation for every company-visible table
        leaks = []
        for tb in ["trucks", "bookings", "gate_passes", "gate_entries", "truck_assignments"]:
            with e.as_user("companyA") as c:
                if tb == "trucks":
                    other = c.execute("select count(*) from public.trucks where transport_company_id <> %s", (e.users["companyA"],)).fetchone()[0]
                elif tb in ("bookings", "gate_entries", "truck_assignments"):
                    other = c.execute(f"select count(*) from public.{tb} x join public.trucks t on t.id = x.truck_id where t.transport_company_id <> %s", (e.users["companyA"],)).fetchone()[0]
                else:
                    other = c.execute("select count(*) from public.gate_passes where booking_id = %s", (pb["booking"],)).fetchone()[0]
                if other:
                    leaks.append(tb)
        check("R2", "company A sees none of company B's trucks, bookings, passes, entries or assignments", not leaks, f"leaks: {leaks}")

        # R3 v_waiting_queue must not show another company's trucks (DB4)
        with e.as_user("companyA") as c:
            vis = c.execute("select registration_number from public.v_waiting_queue").fetchall()
        check("R3", "company A cannot see company B's truck in v_waiting_queue", not any(r[0] == "AP31BB0001" for r in vis),
              f"company A saw {[r[0] for r in vis]}")

        # R4 cross-company truck writes
        with e.as_user("companyA") as c:
            ins = sqlstate(lambda: c.execute("insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values ('AP31ZZ9999','FLATBED','x','9876543210',%s)", (e.users["companyB"],)))
            upd = c.execute("update public.trucks set driver_name='hijack' where id=%s", (b1,)).rowcount
            dele = c.execute("delete from public.trucks where id=%s", (b1,)).rowcount
            move = sqlstate(lambda: c.execute("update public.trucks set transport_company_id=%s where id=%s", (e.users["companyB"], a1)))
        check("R4", "company A cannot insert, update, delete or re-own company B's trucks",
              ins == "42501" and upd == 0 and dele == 0 and move == "42501", f"insert={ins} update_rows={upd} delete_rows={dele} reassign={move}")

        # R5 staff cannot register trucks
        with e.as_user("guard") as c:
            st = sqlstate(lambda: c.execute("insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values ('AP31GG0001','FLATBED','x','9876543210',%s)", (e.users["guard"],)))
        check("R5", "a security guard cannot register a truck", st == "42501", f"sqlstate={st}")

        # R6 no direct writes to operational tables for any role
        writes = []
        for who in ["companyA", "guard", "operator", "manager"]:
            for stmt in ["update public.bookings set status='COMPLETED'", "update public.gate_passes set status='ACTIVE'",
                         "delete from public.gate_entries", "update public.truck_assignments set status='COMPLETED'",
                         "update public.loading_bays set status='AVAILABLE'", "delete from public.profiles",
                         "insert into public.gate_entries (truck_id, booking_id, gate_pass_id) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid())"]:
                with e.as_user(who) as c:
                    if sqlstate(lambda: c.execute(stmt)) != "42501":
                        writes.append(f"{who}: {stmt[:40]}")
        check("R6", "no role can write bookings, passes, entries, assignments, bays or profiles directly", not writes, "; ".join(writes))

        # R7 role escalation
        with e.as_user("companyA") as c:
            esc = sqlstate(lambda: c.execute("update public.profiles set role='manager' where id=%s", (e.users["companyA"],)))
        check("R7a", "a user cannot change their own role (no UPDATE privilege)", esc == "42501", f"sqlstate={esc}")
        with e.admin() as c:
            c.execute("grant update on public.profiles to authenticated")  # remove the first line of defence
        with e.as_user("companyA") as c:
            esc2 = sqlstate(lambda: c.execute("update public.profiles set role='manager' where id=%s", (e.users["companyA"],)))
        with e.admin() as c:
            c.execute("revoke update on public.profiles from authenticated")
        check("R7b", "even with UPDATE granted, the profile trigger blocks a role change", esc2 == "42501", f"sqlstate={esc2}")
        e.add_user("signup", None, {"role": "manager"})
        role = e.q("select role from public.profiles where id=%s", e.users["signup"])[0][0]
        check("R7c", "sign-up metadata {role: manager} still produces a transport_company profile", role == "transport_company", f"role={role}")

        # R8 function role gates
        gates = {
            ("companyA", "scan_gate_pass('x')"): "42501",
            ("guard", f"create_booking_with_pass('{a1}', now()+interval '3 hours')"): "42501",
            ("operator", f"record_truck_exit('{uuid.uuid4()}')"): "42501",
            ("companyA", "dashboard_stats()"): "42501",
            ("companyA", "allocate_loading_bays()"): "42501",
            ("guard", f"start_loading('{uuid.uuid4()}')"): "42501",
            ("manager", f"complete_loading('{uuid.uuid4()}')"): "42501",
            ("companyA", "_allocate_bays()"): "42501",
            ("operator", "_allocate_bays()"): "42501",
            ("operator", "allocate_loading_bays()"): "42501",
            ("companyA", f"approve_company('{uuid.uuid4()}', true)"): "42501",
            ("operator", f"approve_company('{uuid.uuid4()}', true)"): "42501",
            ("guard", f"authorize_exit_without_loading('{uuid.uuid4()}', 'reason text')"): "42501",
            ("operator", f"set_bay_maintenance('{uuid.uuid4()}', true, null)"): "42501",
            ("companyA", "expire_stale_passes_and_no_shows()"): "42501",
            ("manager", "_log_event('BOOKING_CREATED')"): "42501",
            ("guard", "dashboard_stats()"): "42501",
        }
        bad = []
        for (who, call), want in gates.items():
            with e.as_user(who) as c:
                got = sqlstate(lambda: c.execute(f"select public.{call}"))
                if got != want:
                    bad.append(f"{who} {call.split('(')[0]} -> {got}")
        check("R8", "every RPC rejects the wrong role, and _allocate_bays is not callable by users", not bad, "; ".join(bad))

        # R9 cross-company cancel/reissue
        with e.as_user("companyA") as c:
            cx = sqlstate(lambda: c.execute("select public.cancel_booking(%s)", (pb["booking"],)))
            rx = sqlstate(lambda: c.execute("select * from public.reissue_gate_pass(%s)", (pb["booking"],)))
        check("R9", "company A cannot cancel or reissue company B's booking", cx == "P0001" and rx == "P0001", f"cancel={cx} reissue={rx}")

        # R10 visibility facts used by the app
        with e.as_user("operator") as c:
            ob = c.execute("select count(*) from public.bookings").fetchone()[0]
            ot = c.execute("select count(*) from public.trucks").fetchone()[0]
        with e.as_user("companyA") as c:
            cb = c.execute("select count(*) from public.loading_bays").fetchone()[0]
            tokcols = c.execute("select count(*) from public.gate_passes where token_hash is not null").fetchone()[0]
        # R11 truck identity can change while the truck is inside and assigned
        with e.as_user("companyA") as c:
            n = sqlstate(lambda: c.execute("update public.trucks set truck_type='TIPPER', registration_number='AP31XX0000' where id=%s", (a1,)))
        row = e.q("select t.registration_number, t.truck_type, b.supported_truck_type, a.status from public.truck_assignments a join public.trucks t on t.id=a.truck_id join public.loading_bays b on b.id=a.loading_bay_id where a.truck_id=%s", a1)
        check("R11", "D7: registration and type cannot change while the truck is inside (update refused)",
              n == "P0001", f"result={n} truck/bay now={row}")
        with e.as_user("companyA") as c:
            d = sqlstate(lambda: c.execute("delete from public.trucks where id=%s", (a1,)))
        record("R12", "RULE", "deleting a truck that has bookings fails on the foreign key (raw 23503 to the caller)", f"sqlstate={d}")
        record("R10", "RULE", "visibility used by the app",
               f"operator sees {ob} bookings and {ot} trucks (all companies); company sees {cb} bays; company can read token_hash of {tokcols} own pass(es)")


# ============================================================================== B: booking capacity
def tests_booking(t: str) -> None:
    with env(t, "book") as e:
        e.standard_users()
        trucks = [e.add_truck("companyA" if i % 2 else "companyB", f"AP31CP{i:04d}") for i in range(8)]
        slot = next_slot(5)

        def mk(i):
            owner = "companyA" if i % 2 else "companyB"
            return lambda: e.as_user(owner).execute("select * from public.create_booking_with_pass(%s,%s)", (trucks[i], slot)).fetchone()

        res = run_parallel([mk(i) for i in range(8)])
        ok = sum(1 for r in res if r[0] == "ok")
        full = sum(1 for r in res if r[0] == "err" and "slot is full" in r[1])
        stored = e.q("select count(*) from public.bookings where booked_slot=%s and status='BOOKED'", slot)[0][0]
        check("B1", "8 concurrent bookings for one slot: exactly 3 succeed (capacity 3)", ok == 3 and full == 5 and stored == 3,
              f"succeeded={ok} full={full} stored={stored}")

        slot2 = next_slot(6)
        res = run_parallel([lambda: e.as_user("companyB").execute("select * from public.create_booking_with_pass(%s,%s)", (trucks[0], slot2)).fetchone()
                            for _ in range(4)])
        ok2 = sum(1 for r in res if r[0] == "ok")
        check("B2", "4 concurrent bookings of the same truck and slot: exactly 1 succeeds", ok2 == 1, f"succeeded={ok2}; {[r[1] for r in res if r[0]=='err'][:1]}")

        first = e.q("select id from public.bookings where booked_slot=%s and status='BOOKED' limit 1", slot)[0][0]
        owner = e.q("select t.transport_company_id from public.bookings b join public.trucks t on t.id=b.truck_id where b.id=%s", first)[0][0]
        who = "companyA" if str(owner) == e.users["companyA"] else "companyB"
        e.as_user(who).execute("select public.cancel_booking(%s)", (first,))
        free_truck = [tr for i, tr in enumerate(trucks) if not e.q("select 1 from public.bookings where truck_id=%s and booked_slot=%s", tr, slot)][0]
        fowner = "companyA" if trucks.index(free_truck) % 2 else "companyB"
        st = sqlstate(lambda: e.book(fowner, free_truck, slot))
        check("B3", "a cancelled booking frees its capacity", st is None, f"sqlstate={st}")

        half = slot.replace(minute=30)
        utc_on_ist_hour = next_slot(8).astimezone(timezone.utc)  # e.g. 04:30Z == 10:00 IST
        s_half = sqlstate(lambda: e.book("companyA", trucks[1], half))
        s_utc = sqlstate(lambda: e.book("companyA", trucks[3], utc_on_ist_hour))
        s_far = sqlstate(lambda: e.book("companyA", trucks[5], next_slot(24 * 15)))
        s_past = sqlstate(lambda: e.book("companyA", trucks[7], next_slot(-1)))
        check("B4", "slot rules: IST half-hour rejected, UTC value on an IST hour accepted, >14 days and past rejected",
              s_half == "P0001" and s_utc is None and s_far == "P0001" and s_past == "P0001",
              f"half={s_half} utc_ist_hour={s_utc} far={s_far} past={s_past}")

        # capacity rule for COMPLETED bookings is checked in D6


# ============================================================================== Q: QR passes
def tests_qr(t: str) -> None:
    with env(t, "qr") as e:
        e.standard_users()
        e.add_bay("Bay 1", None)
        trs = [e.add_truck("companyA", f"AP31QR{i:04d}") for i in range(6)]
        p = e.book("companyA", trs[0], next_slot(2))

        tok = p["token"]
        h = e.q("select token_hash from public.gate_passes where id=%s", p["pass"])[0][0]
        import hashlib
        found = e.q("select count(*) from (select row_to_json(x)::text j from public.gate_passes x union all select row_to_json(y)::text from public.bookings y) z where j like %s", f"%{tok}%")[0][0]
        check("Q1", "token is 64 hex chars, only its SHA-256 is stored, raw token stored nowhere",
              len(tok) == 64 and all(ch in "0123456789abcdef" for ch in tok) and h == hashlib.sha256(tok.encode()).hexdigest() and found == 0,
              f"len={len(tok)} stored_raw={found}")

        r1 = e.scan(tok)
        r2 = e.scan(tok, "guard2")
        check("Q2", "replay: second scan of a used pass is rejected", r1["out_result"] == "ENTERED" and r2["out_result"] == "USED",
              f"{r1['out_result']} then {r2['out_result']}")

        p2 = e.book("companyA", trs[1], next_slot(2))
        res = run_parallel([(lambda g=g: e.scan(p2["token"], g)) for g in ["guard", "guard2"] * 5])
        outcomes = [r[1]["out_result"] if r[0] == "ok" else r[1] for r in res]
        entries = e.q("select count(*) from public.gate_entries where gate_pass_id=%s", p2["pass"])[0][0]
        check("Q3", "10 concurrent scans of one pass: exactly one ENTERED, one gate entry", outcomes.count("ENTERED") == 1 and entries == 1,
              f"ENTERED={outcomes.count('ENTERED')} USED={outcomes.count('USED')} errors={[o for o in outcomes if o not in ('ENTERED','USED')]} entries={entries}")

        p3 = e.book("companyA", trs[2], next_slot(3))
        with e.as_user("companyA") as c:
            new = c.execute("select * from public.reissue_gate_pass(%s)", (p3["booking"],)).fetchone()
        old = e.scan(p3["token"])
        newr = e.scan(new[1])
        check("Q4", "reissue invalidates the old token; the new token works", old["out_result"] == "INVALID" and newr["out_result"] == "ENTERED",
              f"old={old['out_result']} new={newr['out_result']}")

        p4 = e.book("companyA", trs[3], next_slot(4))
        e.as_user("companyA").execute("select public.cancel_booking(%s)", (p4["booking"],))
        check("Q5", "a cancelled pass is rejected", e.scan(p4["token"])["out_result"] == "CANCELLED")

        p5 = e.book("companyA", trs[4], next_slot(4))
        e.q("update public.gate_passes set issued_at = now() - interval '10 hours', expires_at = now() - interval '1 minute' where id=%s returning 1", p5["pass"])
        r5 = e.scan(p5["token"])
        st5 = e.q("select status from public.gate_passes where id=%s", p5["pass"])[0][0]
        check("Q6", "an expired pass is rejected and marked EXPIRED", r5["out_result"] == "EXPIRED" and st5 == "EXPIRED", f"{r5['out_result']} status={st5}")

        p6 = e.book("companyA", trs[5], next_slot(24 * 13))
        r6 = e.scan(p6["token"], arrive=False)
        st6 = e.q("select status from public.gate_passes where id=%s", p6["pass"])[0][0]
        check("Q7", "D2: a pass for a slot 13 days ahead is refused as TOO_EARLY and stays ACTIVE",
              r6["out_result"] == "TOO_EARLY" and st6 == "ACTIVE", f"result={r6['out_result']} pass={st6} msg={r6['out_message']}")

    with env(t, "qr2") as e:
        e.standard_users()
        tr = e.add_truck("companyA", "AP31QR9999")
        pa = e.book("companyA", tr, next_slot(2))
        pb = e.book("companyA", tr, next_slot(3))
        e.scan(pa["token"])
        rb = e.scan(pb["token"])
        stb = e.q("select status from public.gate_passes where id=%s", pb["pass"])[0][0]
        record("Q8", "RULE", "second valid pass for a truck already inside", f"result={rb['out_result']}; second pass stays {stb}")


# ============================================================================== A: allocation
def tests_alloc(t: str) -> None:
    with env(t, "alloc") as e:
        e.standard_users()
        e.add_bay("Bay F", "FLATBED")
        e.add_bay("Bay T", "TRAILER")
        e.add_bay("Bay M", None, "MAINTENANCE")
        f1 = e.add_truck("companyA", "AP31AL0001", "FLATBED")
        f2 = e.add_truck("companyA", "AP31AL0002", "FLATBED")
        t1 = e.add_truck("companyB", "AP31AL0003", "TIPPER")
        tr1 = e.add_truck("companyB", "AP31AL0004", "TRAILER")
        ents = {}
        for i, (k, tr, owner) in enumerate([("f1", f1, "companyA"), ("f2", f2, "companyA"), ("t1", t1, "companyB"), ("tr1", tr1, "companyB")]):
            ents[k] = e.scan(e.book(owner, tr, next_slot(2 + i))["token"])["out_gate_entry_id"]
            time.sleep(0.01)
        asg = {r[0]: r[1] for r in e.q("select t.registration_number, b.bay_name from public.truck_assignments a join public.trucks t on t.id=a.truck_id join public.loading_bays b on b.id=a.loading_bay_id where a.status='ASSIGNED'")}
        queue = [r[0] for r in e.q("select registration_number from public.v_waiting_queue order by queue_position")]
        check("A1", "FIFO + compatibility: first flatbed and the trailer get their bays; second flatbed and the tipper wait; MAINTENANCE bay unused",
              asg == {"AP31AL0001": "Bay F", "AP31AL0004": "Bay T"} and queue == ["AP31AL0002", "AP31AL0003"], f"assigned={asg} queue={queue}")

        aid = e.q("select a.id from public.truck_assignments a where a.gate_entry_id=%s", ents["f1"])[0][0]
        st_c = sqlstate(lambda: e.as_user("operator").execute("select public.complete_loading(%s)", (aid,)))
        e.as_user("operator").execute("select public.start_loading(%s)", (aid,))
        st_s = sqlstate(lambda: e.as_user("operator").execute("select public.start_loading(%s)", (aid,)))
        check("A2", "loading state machine: cannot complete before start, cannot start twice", st_c == "P0001" and st_s == "P0001", f"complete_early={st_c} start_twice={st_s}")

        e.as_user("operator").execute("select public.complete_loading(%s)", (aid,))
        nxt = e.q("select t.registration_number, b.bay_name, b.status from public.truck_assignments a join public.trucks t on t.id=a.truck_id join public.loading_bays b on b.id=a.loading_bay_id where a.status='ASSIGNED' and b.bay_name='Bay F'")
        check("A3", "completing loading frees the bay and assigns the next waiting compatible truck", nxt == [("AP31AL0002", "Bay F", "OCCUPIED")], f"{nxt}")

    with env(t, "alloc2") as e:
        e.standard_users()
        e.add_bay("Bay 1", None, "MAINTENANCE")
        trs = [e.add_truck("companyA", f"AP31CC{i:04d}") for i in range(6)]
        for i, tr in enumerate(trs):
            e.scan(e.book("companyA", tr, next_slot(2 + i))["token"])
        e.q("update public.loading_bays set status='AVAILABLE' returning 1")
        res = run_parallel([lambda: e.as_user("manager").execute("select public.allocate_loading_bays()").fetchone()[0] for _ in range(8)])
        total = sum(r[1] for r in res if r[0] == "ok")
        active = e.q("select count(*) from public.truck_assignments where status in ('ASSIGNED','LOADING')")[0][0]
        errs = [r[1] for r in res if r[0] == "err"]
        check("A4", "8 concurrent allocations with one bay and 6 waiting trucks: exactly one assignment", total == 1 and active == 1 and not errs,
              f"allocated={total} active={active} errors={errs}")


# ============================================================================== E: exit
def tests_exit(t: str) -> None:
    with env(t, "exit") as e:
        e.standard_users()
        e.add_bay("Bay 1", "FLATBED")
        a = e.add_truck("companyA", "AP31EX0001", "FLATBED")
        b = e.add_truck("companyA", "AP31EX0002", "TIPPER")
        ea = e.scan(e.book("companyA", a, next_slot(2))["token"])["out_gate_entry_id"]
        eb = e.scan(e.book("companyA", b, next_slot(2))["token"])["out_gate_entry_id"]
        r = e.exit(ea)
        check("E1", "exit blocked while the assignment is ASSIGNED", r["out_result"] == "LOADING_NOT_COMPLETE", r["out_result"])
        aid = e.q("select id from public.truck_assignments where gate_entry_id=%s", ea)[0][0]
        e.as_user("operator").execute("select public.start_loading(%s)", (aid,))
        e.as_user("operator").execute("select public.complete_loading(%s)", (aid,))
        res = run_parallel([lambda: e.exit(ea, "guard"), lambda: e.exit(ea, "guard2")])
        outs = sorted(x[1]["out_result"] for x in res if x[0] == "ok")
        row = e.q("select ge.status, ge.exited_by is not null, b.status from public.gate_entries ge join public.bookings b on b.id=ge.booking_id where ge.id=%s", ea)[0]
        check("E2", "after loading completes, two concurrent exits give one EXITED and one ALREADY_EXITED; booking COMPLETED; exited_by set",
              outs == ["ALREADY_EXITED", "EXITED"] and row == ("EXITED", True, "COMPLETED"), f"{outs} {row}")
        r3 = e.exit(eb)
        check("E3", "D1: a waiting truck with no completed loading and no manager approval cannot exit",
              r3["out_result"] == "EXIT_NOT_APPROVED", f"result={r3['out_result']}")

    # E4 race: exit in progress while the allocator assigns a bay to the same truck
    with env(t, "exitrace") as e:
        e.standard_users()
        bay = e.add_bay("Bay 1", None, "MAINTENANCE")
        tr = e.add_truck("companyA", "AP31RC0001")
        ent = e.scan(e.book("companyA", tr, next_slot(2))["token"])["out_gate_entry_id"]
        g = e.as_user("guard", autocommit=False)
        g.execute("select * from public.record_truck_exit(%s)", (ent,)).fetchone()  # exit decided, not yet committed
        e.q("update public.loading_bays set status='AVAILABLE' where id=%s returning 1", bay)
        out = {}

        def alloc():
            try:
                out["n"] = e.as_user("manager").execute("select public.allocate_loading_bays()").fetchone()[0]
            except psycopg.Error as ex:
                out["err"] = ex.sqlstate
        th = threading.Thread(target=alloc)
        th.start()
        time.sleep(1.0)
        blocked = th.is_alive()
        g.commit()
        th.join(10)
        state = e.q("select ge.status, a.status, b.status from public.gate_entries ge left join public.truck_assignments a on a.gate_entry_id=ge.id cross join public.loading_bays b where ge.id=%s", ent)[0]
        check("E4", "exit and allocation racing on one truck never leave a bay assigned to a truck that has left",
              not (state[0] == "EXITED" and state[1] in ("ASSIGNED", "LOADING")),
              f"allocator_blocked_during_exit={blocked} allocated={out.get('n')} entry={state[0]} assignment={state[1]} bay={state[2]}")


    # E5 race, other order: allocator has assigned (not committed) when the guard tries the exit
    with env(t, "exitrace2") as e:
        e.standard_users()
        bay = e.add_bay("Bay 1", None, "MAINTENANCE")
        tr = e.add_truck("companyA", "AP31RC0002")
        ent = e.scan(e.book("companyA", tr, next_slot(2))["token"])["out_gate_entry_id"]
        e.q("update public.loading_bays set status='AVAILABLE' where id=%s returning 1", bay)
        op = e.admin(autocommit=False)  # the allocator as run inside an RPC
        n = op.execute("select public._allocate_bays()").fetchone()[0]
        out = {}
        th = threading.Thread(target=lambda: out.update(r=e.exit(ent)))
        th.start()
        time.sleep(1.0)
        waited = th.is_alive()
        op.commit()
        th.join(10)
        state = e.q("select ge.status, a.status from public.gate_entries ge left join public.truck_assignments a on a.gate_entry_id=ge.id where ge.id=%s", ent)[0]
        check("E5", "exit attempted while an allocation of the same truck is in flight is refused once the allocation commits",
              n == 1 and out.get("r", {}).get("out_result") == "LOADING_NOT_COMPLETE" and state == ("INSIDE", "ASSIGNED"),
              f"allocated={n} exit_waited={waited} exit={out.get('r', {}).get('out_result')} final={state}")


# ============================================================================== L: lock ordering
def tests_locks(t: str) -> None:
    with env(t, "locks") as e:
        e.standard_users()
        tr = e.add_truck("companyA", "AP31LK0001")
        p = e.book("companyA", tr, next_slot(3))
        # Session 1 takes locks in scan_gate_pass's order (pass, then booking); session 2 runs the real cancel_booking.
        import re
        fdef = e.q("select pg_get_functiondef('public.scan_gate_pass(text)'::regprocedure)")[0][0]
        locked = [m.group(1) for m in re.finditer(r"FROM public\.(\w+)[^;]*?FOR UPDATE", fdef)]
        order = locked.index("gate_passes") < locked.index("bookings")
        s1 = e.admin(autocommit=False)  # row locks are the same whoever takes them; the guard role has no UPDATE grant
        first, second = ("gate_passes", "bookings") if order else ("bookings", "gate_passes")
        ids = {"gate_passes": p["pass"], "bookings": p["booking"]}
        s1.execute(f"select 1 from public.{first} where id=%s for update", (ids[first],)).fetchall()
        res = {}

        def cancel():
            try:
                e.as_user("companyA").execute("select public.cancel_booking(%s)", (p["booking"],))
                res["cancel"] = "ok"
            except psycopg.Error as ex:
                res["cancel"] = ex.sqlstate
        th = threading.Thread(target=cancel)
        th.start()
        time.sleep(0.5)
        try:
            s1.execute(f"select 1 from public.{second} where id=%s for update", (ids[second],)).fetchall()
            res["scan"] = "ok"
            s1.commit()
        except psycopg.Error as ex:
            res["scan"] = ex.sqlstate
            s1.rollback()
        th.join(10)
        deadlock = "40P01" in (res.get("scan"), res.get("cancel"))
        check("L1", "scan's lock order versus cancel_booking cannot deadlock",
              not deadlock, f"scan locks {first} then {second}; scan_side={res.get('scan')} cancel_side={res.get('cancel')}")

    # L2 stress the real functions together
    with env(t, "locks2") as e:
        e.standard_users()
        trs = [e.add_truck("companyA", f"AP31ST{i:04d}") for i in range(30)]
        passes = [e.book("companyA", tr, next_slot(2 + (i // 3))) for i, tr in enumerate(trs)]
        dl = 0
        others = []
        for p in passes:
            fns = [lambda p=p: e.scan(p["token"]),
                   lambda p=p: e.as_user("companyA").execute("select public.cancel_booking(%s)", (p["booking"],)),
                   lambda p=p: e.as_user("companyA").execute("select * from public.reissue_gate_pass(%s)", (p["booking"],)).fetchone()]
            for r in run_parallel(fns):
                if r[0] == "err":
                    if r[1].startswith("40P01"):
                        dl += 1
                    elif not r[1].startswith("P0001"):
                        others.append(r[1])
        record("L2", "RULE", "30 rounds of scan + cancel + reissue racing on the same pass",
               f"deadlocks={dl} unexpected_errors={others[:2]} (timing-dependent; L1 is the deterministic check)")


# ============================================================================== AU: audit attribution
def tests_audit(t: str) -> None:
    with env(t, "audit") as e:
        cols = {r[0] for r in e.q("select table_name||'.'||column_name from information_schema.columns where table_schema='public'")}
        want = {"bookings created_by": "bookings.created_by", "booking cancelled_by": "bookings.cancelled_by",
                "pass reissued_by": "gate_passes.reissued_by", "entry entered_by": "gate_entries.entered_by",
                "exit exited_by": "gate_entries.exited_by", "assignment assigned_by": "truck_assignments.assigned_by",
                "loading started_by": "truck_assignments.started_by", "loading completed_by": "truck_assignments.completed_by"}
        has_events = "operational_events.action" in cols
        missing = [k for k, c in want.items() if c not in cols and not has_events]
        check("AU1", "every operational action records who did it", not missing, f"missing: {missing}" if missing else ("operational_events table" if has_events else ""))


def tests_audit_events(t: str) -> None:
    with env(t, "audit2") as e:
        if not e.q("select to_regclass('public.operational_events') is not null")[0][0]:
            record("AU2", "FAIL", "operational_events log exists and records each action", "table not present")
            return
        e.standard_users()
        e.add_bay("Bay 1", None)
        tr = e.add_truck("companyA", "AP31AU0001")
        tr2 = e.add_truck("companyA", "AP31AU0002")
        p = e.book("companyA", tr, next_slot(2))
        with e.as_user("companyA") as c:
            p_new = c.execute("select * from public.reissue_gate_pass(%s)", (p["booking"],)).fetchone()
        e.scan(p["token"])  # old token -> rejected, logged
        ent = e.scan(p_new[1])["out_gate_entry_id"]
        e.exit(ent)  # rejected: loading not complete
        aid = e.q("select id from public.truck_assignments where gate_entry_id=%s", ent)[0][0]
        e.as_user("operator").execute("select public.start_loading(%s)", (aid,))
        e.as_user("operator").execute("select public.complete_loading(%s)", (aid,))
        e.exit(ent)
        p2 = e.book("companyA", tr2, next_slot(3))
        e.as_user("companyA").execute("select public.cancel_booking(%s)", (p2["booking"],))
        ev = e.q("select action, result, actor_id::text, actor_role from public.operational_events order by id")
        got = [(a, r) for a, r, _, _ in ev]
        want = [("BOOKING_CREATED", "BOOKED"), ("PASS_REISSUED", "ACTIVE"), ("PASS_SCANNED", "INVALID"),
                ("ENTRY_RECORDED", "ENTERED"), ("BAY_ASSIGNED", "ASSIGNED"), ("EXIT_REJECTED", "LOADING_NOT_COMPLETE"),
                ("LOADING_STARTED", "LOADING"), ("LOADING_COMPLETED", "COMPLETED"), ("EXIT_RECORDED", "EXITED"),
                ("BOOKING_CREATED", "BOOKED"), ("BOOKING_CANCELLED", "CANCELLED")]
        roles_ok = all((role == "transport_company" and uid == e.users["companyA"]) if a in ("BOOKING_CREATED", "PASS_REISSUED", "BOOKING_CANCELLED")
                       else (role == "security_guard" and uid == e.users["guard"]) if a in ("PASS_SCANNED", "ENTRY_RECORDED", "EXIT_REJECTED", "EXIT_RECORDED", "BAY_ASSIGNED")
                       else (role == "loading_operator" and uid == e.users["operator"]) for a, _, uid, role in ev)
        check("AU2", "the full workflow writes one event per action, in order, with the right actor and role",
              got == want and roles_ok, f"events={got if got != want else len(got)} roles_ok={roles_ok}")
        with e.as_user("companyA") as c:
            seen_c = c.execute("select count(*) from public.operational_events").fetchone()[0]
            ins = sqlstate(lambda: c.execute("insert into public.operational_events (action) values ('BOOKING_CREATED')"))
            call = sqlstate(lambda: c.execute("select public._log_event('BOOKING_CREATED')"))
        with e.as_user("manager") as c:
            seen_m = c.execute("select count(*) from public.operational_events").fetchone()[0]
        upd = sqlstate(lambda: e.q("update public.operational_events set result='x' returning 1"))
        dele = sqlstate(lambda: e.q("delete from public.operational_events returning 1"))
        check("AU3", "the log is manager-readable only, cannot be written by users, and is append-only even for the owner",
              seen_c == 0 and seen_m == len(ev) and ins == "42501" and call == "42501" and upd == "42501" and dele == "42501",
              f"company_sees={seen_c} manager_sees={seen_m} insert={ins} call_writer={call} owner_update={upd} owner_delete={dele}")


# ============================================================================== D: approved business rules
def tests_decisions(t: str) -> None:
    # D4 company approval -------------------------------------------------------------------------
    with env(t, "d4") as e:
        e.standard_users()
        e.add_user("newco", "transport_company", approve=False)
        ins = lambda: e.as_user("newco").execute("insert into public.trucks (registration_number, truck_type, driver_name, driver_phone, transport_company_id) values ('AP31NC0001','FLATBED','x','9876543210',%s)", (e.users["newco"],))
        st_before = sqlstate(ins)
        has = e.has_function("approve_company")
        with e.as_user("newco") as c:
            self_approve = sqlstate(lambda: c.execute("update public.profiles set approved_at = now() where id=%s", (e.users["newco"],)))
        if has:
            e.as_user("manager").execute("select * from public.approve_company(%s, true)", (e.users["newco"],))
        st_after = sqlstate(ins)
        tid = e.q("select id from public.trucks where registration_number='AP31NC0001'")
        bk = sqlstate(lambda: e.book("newco", str(tid[0][0]), next_slot(3))) if tid else "no truck"
        check("D4a", "an unapproved company cannot register trucks or approve itself; after manager approval it can register and book",
              st_before == "42501" and self_approve == "42501" and st_after is None and bk is None,
              f"before={st_before} self_approve={self_approve} after={st_after} booking={bk}")
        if has:
            e.as_user("manager").execute("select * from public.approve_company(%s, false)", (e.users["newco"],))
            bk2 = sqlstate(lambda: e.book("newco", str(tid[0][0]), next_slot(4)))
            check("D4b", "after approval is revoked, booking is refused", bk2 == "42501", f"booking={bk2}")

    # D6 capacity counts every non-cancelled booking ---------------------------------------------
    with env(t, "d6") as e:
        e.standard_users()
        trs = [e.add_truck("companyA", f"AP31D6{i:04d}") for i in range(4)]
        slot = next_slot(6)
        ps = [e.book("companyA", trs[i], slot) for i in range(3)]
        e.q("update public.bookings set status='COMPLETED' where id=%s returning 1", ps[0]["booking"])
        st = sqlstate(lambda: e.book("companyA", trs[3], slot))
        check("D6", "a slot with 2 open and 1 completed booking is full (capacity 3 counts non-cancelled)", st == "P0001", f"sqlstate={st}")

    # D1 exits without loading ----------------------------------------------------------------------
    with env(t, "d1") as e:
        e.standard_users()
        if not e.has_function("authorize_exit_without_loading"):
            record("D1", "FAIL", "manager-approved exit without loading", "authorize_exit_without_loading not present")
        else:
            bay = e.add_bay("Bay F", "FLATBED")
            t1 = e.add_truck("companyA", "AP31D10001", "FLATBED")   # gets the bay
            t2 = e.add_truck("companyA", "AP31D10002", "FLATBED")   # waits
            t3 = e.add_truck("companyA", "AP31D10003", "TIPPER")    # waits, no compatible bay
            e1 = e.scan(e.book("companyA", t1, next_slot(2))["token"])["out_gate_entry_id"]
            e2 = e.scan(e.book("companyA", t2, next_slot(2))["token"])["out_gate_entry_id"]
            e3 = e.scan(e.book("companyA", t3, next_slot(2))["token"])["out_gate_entry_id"]
            stages = dict(e.q("select gate_entry_id::text, stage||':'||can_exit from public.v_inside_trucks"))
            g_auth = sqlstate(lambda: e.as_user("guard").execute("select * from public.authorize_exit_without_loading(%s, 'breakdown at gate')", (e3,)))
            short = sqlstate(lambda: e.as_user("manager").execute("select * from public.authorize_exit_without_loading(%s, 'no')", (e3,)))
            r = e.as_user("manager").execute("select * from public.authorize_exit_without_loading(%s, 'Driver reported brake fault')", (e3,)).fetchone()
            x3 = e.exit(e3)
            check("D1a", "waiting truck: guard cannot approve, reason must be >=5 chars, manager approval lets the guard record the exit",
                  g_auth == "42501" and short == "P0001" and r[1] is None and x3["out_result"] == "EXITED" and "without loading" in x3["out_message"],
                  f"guard={g_auth} short_reason={short} cancelled={r[1]} exit={x3['out_result']}")
            # truck 1 is ASSIGNED to the only bay; approve its exit -> assignment cancelled, bay goes to truck 2
            a1 = e.q("select id from public.truck_assignments where gate_entry_id=%s", e1)[0][0]
            r1 = e.as_user("manager").execute("select * from public.authorize_exit_without_loading(%s, 'Load order cancelled by customer')", (e1,)).fetchone()
            st = e.q("select (select status from public.truck_assignments where id=%s), (select status from public.truck_assignments where gate_entry_id=%s), (select status from public.loading_bays where id=%s)", a1, e2, bay)[0]
            q = [x[0] for x in e.q("select registration_number from public.v_waiting_queue")]
            x1 = e.exit(e1)
            check("D1b", "assigned truck: approval cancels the unstarted assignment, frees the bay, the next truck gets it, the first truck can exit",
                  str(r1[1]) == str(a1) and st == ("CANCELLED", "ASSIGNED", "OCCUPIED") and q == [] and x1["out_result"] == "EXITED",
                  f"cancelled={r1[1] == a1} statuses={st} queue={q} exit={x1['out_result']}")
            a2 = e.q("select id from public.truck_assignments where gate_entry_id=%s", e2)[0][0]
            e.as_user("operator").execute("select public.start_loading(%s)", (a2,))
            loading = sqlstate(lambda: e.as_user("manager").execute("select * from public.authorize_exit_without_loading(%s, 'Driver emergency call')", (e2,)))
            check("D1c", "a truck that is loading cannot be approved to leave until loading completes", loading == "P0001", f"sqlstate={loading}")
            check("D1d", "v_inside_trucks marks only exit-eligible trucks as can_exit",
                  stages.get(str(e1)) == "ASSIGNED:false" and stages.get(str(e2)) == "WAITING:false" and stages.get(str(e3)) == "WAITING:false",
                  f"{stages}")
            # allocator must not hand a bay to a truck approved to leave
            t4 = e.add_truck("companyA", "AP31D10004", "TIPPER")
            e4 = e.scan(e.book("companyA", t4, next_slot(3))["token"])["out_gate_entry_id"]
            e.as_user("manager").execute("select * from public.authorize_exit_without_loading(%s, 'Wrong material booked')", (e4,))
            e.add_bay("Bay T", "TIPPER")
            e.as_user("manager").execute("select public.allocate_loading_bays()")
            got = e.q("select count(*) from public.truck_assignments where gate_entry_id=%s", e4)[0][0]
            ready = e.q("select stage, can_exit from public.v_inside_trucks where gate_entry_id=%s", e4)[0]
            check("D1e", "the allocator skips a truck approved to leave, which shows as EXIT_APPROVED and can_exit",
                  got == 0 and ready == ("EXIT_APPROVED", True), f"assignments={got} view={ready}")

    # D5 bay maintenance ------------------------------------------------------------------------------
    with env(t, "d5") as e:
        e.standard_users()
        if not e.has_function("set_bay_maintenance"):
            record("D5", "FAIL", "manager bay maintenance", "set_bay_maintenance not present")
        else:
            b1 = e.add_bay("Bay 1", None)
            ta = e.add_truck("companyA", "AP31D50001")
            tb = e.add_truck("companyA", "AP31D50002")
            ea = e.scan(e.book("companyA", ta, next_slot(2))["token"])["out_gate_entry_id"]
            occ = sqlstate(lambda: e.as_user("manager").execute("select * from public.set_bay_maintenance(%s, true, 'conveyor service')", (b1,)))
            aid = e.q("select id from public.truck_assignments where gate_entry_id=%s", ea)[0][0]
            e.as_user("operator").execute("select public.start_loading(%s)", (aid,))
            # bay is freed and auto-assigned on completion unless someone is waiting; make it free with nobody waiting
            e.as_user("operator").execute("select public.complete_loading(%s)", (aid,))
            e.as_user("manager").execute("select * from public.set_bay_maintenance(%s, true, 'conveyor service')", (b1,))
            eb = e.scan(e.book("companyA", tb, next_slot(3))["token"])["out_gate_entry_id"]
            held = e.q("select count(*) from public.truck_assignments where gate_entry_id=%s", eb)[0][0]
            r = e.as_user("manager").execute("select * from public.set_bay_maintenance(%s, false, null)", (b1,)).fetchone()
            now_assigned = e.q("select count(*) from public.truck_assignments where gate_entry_id=%s and status='ASSIGNED'", eb)[0][0]
            check("D5", "occupied bay cannot go into maintenance; a bay in maintenance receives no truck; reactivating it assigns the waiting truck",
                  occ == "P0001" and held == 0 and r[2] == 1 and now_assigned == 1,
                  f"occupied={occ} assigned_while_maintenance={held} allocated_on_reactivate={r[2]} assigned={now_assigned}")

    # D8 no-shows ------------------------------------------------------------------------------------
    with env(t, "d8") as e:
        e.standard_users()
        if not e.has_function("expire_stale_passes_and_no_shows"):
            record("D8", "FAIL", "no-show sweep", "expire_stale_passes_and_no_shows not present")
        else:
            trs = [e.add_truck("companyA", f"AP31D8{i:04d}") for i in range(3)]
            stale = e.book("companyA", trs[0], next_slot(2))
            fresh = e.book("companyA", trs[1], next_slot(2))
            entered = e.book("companyA", trs[2], next_slot(2))
            e.scan(entered["token"])
            e.q("update public.gate_passes set issued_at = now() - interval '10 hours', expires_at = now() - interval '1 minute' where id in (%s, %s) returning 1", stale["pass"], entered["pass"])
            n = e.q("select public.expire_stale_passes_and_no_shows()")[0][0]
            states = e.q("select (select status from public.bookings where id=%s), (select status from public.gate_passes where id=%s), (select status from public.bookings where id=%s), (select status from public.bookings where id=%s)",
                         stale["booking"], stale["pass"], fresh["booking"], entered["booking"])[0]
            again = e.q("select public.expire_stale_passes_and_no_shows()")[0][0]
            ev = e.q("select count(*) from public.operational_events where action='BOOKING_NO_SHOW'")[0][0]
            check("D8", "sweep marks only expired, never-entered bookings NO_SHOW (pass EXPIRED), is idempotent and logs each change",
                  n == 1 and states == ("NO_SHOW", "EXPIRED", "BOOKED", "BOOKED") and again == 0 and ev == 1,
                  f"changed={n} states={states} rerun={again} events={ev}")

    # dashboard_stats -----------------------------------------------------------------------------------
    with env(t, "dstats") as e:
        e.standard_users()
        e.add_bay("Bay 1", None)
        e.add_bay("Bay 2", None, "MAINTENANCE")
        trs = [e.add_truck("companyA", f"AP31DS{i:04d}") for i in range(3)]
        ents = [e.scan(e.book("companyA", tr, next_slot(2 + i))["token"])["out_gate_entry_id"] for i, tr in enumerate(trs)]
        a = e.q("select id from public.truck_assignments where gate_entry_id=%s", ents[0])[0][0]
        e.as_user("operator").execute("select public.start_loading(%s)", (a,))
        e.as_user("operator").execute("select public.complete_loading(%s)", (a,))  # bay goes to truck 2
        cur = e.as_user("manager").execute("select * from public.dashboard_stats()")
        row = dict(zip([d.name for d in cur.description], cur.fetchone()))
        want = {"trucks_inside": 3, "trucks_waiting": 1, "trucks_assigned": 1, "trucks_loading": 0, "trucks_ready_to_exit": 1,
                "entries_today": 3, "bays_available": 0, "bays_occupied": 1, "bays_maintenance": 1}
        bad = {k: row.get(k) for k, v in want.items() if row.get(k) != v}
        check("DS1", "dashboard_stats counts match the scenario (3 inside: 1 waiting, 1 assigned, 1 ready to exit)", not bad, f"mismatch={bad}" if bad else "")


SUITES = {"R": tests_rls, "B": tests_booking, "Q": tests_qr, "A": tests_alloc, "E": tests_exit, "L": tests_locks, "AU": tests_audit, "AU2": tests_audit_events, "D": tests_decisions}

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--template", required=True)
    ap.add_argument("--only", default=",".join(SUITES))
    ap.add_argument("--json")
    a = ap.parse_args()
    for k in a.only.split(","):
        try:
            SUITES[k](a.template)
        except Exception as ex:  # a crashed suite is a failure, never a silent pass
            record(k, "FAIL", f"suite {k} crashed", repr(ex)[:300])
    p = sum(1 for r in RESULTS if r[1] == "PASS")
    f = sum(1 for r in RESULTS if r[1] == "FAIL")
    n = sum(1 for r in RESULTS if r[1] == "RULE")
    print(f"\nSUMMARY template={a.template} pass={p} fail={f} rule={n}")
    if a.json:
        json.dump(RESULTS, open(a.json, "w"), indent=1)
    sys.exit(1 if f else 0)
