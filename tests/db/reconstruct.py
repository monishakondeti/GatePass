"""Builds a Postgres mirror of the GatePass live schema from the Supabase export CSV.
Every function, view, index, constraint and trigger body is copied verbatim from the CSV."""
import csv, re, sys
from collections import defaultdict, OrderedDict

rows = list(csv.DictReader(open(sys.argv[1], newline="")))
by = defaultdict(list)
for r in rows:
    by[r["kind"]].append(r)

views = {r["name"] for r in by["view"]}
out = []
w = out.append

# --- Supabase-like environment -------------------------------------------------
w("""
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
-- Same definition Supabase uses for auth.uid()
create or replace function auth.uid() returns uuid language sql stable as $f$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         (current_setting('request.jwt.claims', true)::jsonb ->> 'sub')), '')::uuid
$f$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public revoke execute on functions from public;
""")

# --- tables --------------------------------------------------------------------
cols = OrderedDict()
for r in by["column"]:
    t, c = r["name"].split(".", 1)
    if t in views:
        continue
    cols.setdefault(t, []).append((c, r["definition"]))
order = ["profiles", "trucks", "bookings", "gate_passes", "loading_bays", "gate_entries", "truck_assignments"]
assert set(order) == set(cols), (set(cols) - set(order))
for t in order:
    parts = [f"  {c} {d}" for c, d in cols[t]]
    w(f"create table public.{t} (\n" + ",\n".join(parts) + "\n);")

# --- constraints: PK and UNIQUE and CHECK first, FKs last ------------------------
cons = by["constraint"]
def ckind(d):
    return 0 if d.startswith("PRIMARY KEY") else 1 if d.startswith("UNIQUE") else 2 if d.startswith("CHECK") else 3
for r in sorted(cons, key=lambda r: ckind(r["definition"])):
    t, n = r["name"].split(".", 1)
    d = r["definition"]
    d = d.replace("REFERENCES trucks(", "REFERENCES public.trucks(").replace("REFERENCES bookings(", "REFERENCES public.bookings(") \
         .replace("REFERENCES profiles(", "REFERENCES public.profiles(").replace("REFERENCES gate_passes(", "REFERENCES public.gate_passes(") \
         .replace("REFERENCES gate_entries(", "REFERENCES public.gate_entries(").replace("REFERENCES loading_bays(", "REFERENCES public.loading_bays(")
    w(f"alter table public.{t} add constraint {n} {d};")

# --- indexes not created by constraints ------------------------------------------
connames = {r["name"].split(".", 1)[1] for r in cons}
for r in by["index"]:
    n = r["name"].split(".", 1)[1]
    if n in connames:
        continue
    w(r["definition"] + ";")

# --- functions (verbatim) ----------------------------------------------------------
# helper functions first so later bodies validate; plpgsql bodies are not resolved at create time anyway
fn_order = sorted(by["function"], key=lambda r: (r["name"] != "current_app_role", r["name"]))
for r in fn_order:
    w(r["definition"].rstrip() + ";")
w("revoke execute on all functions in schema public from public;")

# --- view ---------------------------------------------------------------------------
for r in by["view"]:
    w(f"create view public.{r['name']} as {r['definition'].strip().rstrip(';')};")

# --- triggers ---------------------------------------------------------------------
for r in by["trigger"]:
    d = r["definition"].replace("EXECUTE FUNCTION handle_new_user()", "EXECUTE FUNCTION public.handle_new_user()") \
                       .replace("EXECUTE FUNCTION protect_profile_privileged_columns()", "EXECUTE FUNCTION public.protect_profile_privileged_columns()")
    w(d + ";")

# --- RLS + policies -------------------------------------------------------------------
for r in by["rls"]:
    if r["definition"].startswith("enabled=t"):
        w(f"alter table public.{r['name']} enable row level security;")
pol_re = re.compile(r"^cmd=(\w+) roles=\{([^}]*)\} using=(.*?) with_check=(.*)$", re.S)
for r in by["policy"]:
    t, n = r["name"].split(".", 1)
    m = pol_re.match(r["definition"])
    cmd, roles, using, check = m.groups()
    s = f"create policy {n} on public.{t} as permissive for {cmd} to {roles}"
    if using.strip():
        s += f" using ({using.strip()})"
    if check.strip():
        s += f" with check ({check.strip()})"
    w(s + ";")

# --- grants -----------------------------------------------------------------------
for r in by["table_grant"]:
    t, g = r["name"].split(":")
    if g in ("postgres",):
        continue
    w(f"grant {r['definition']} on public.{t} to {g};")
fn_args = {}
for r in by["function"]:
    m = re.search(r"FUNCTION public\.(\w+)\(([^)]*)\)", r["definition"])
    args = ", ".join(a.split()[-1] if len(a.split()) == 1 else " ".join(a.split()[1:]) for a in m.group(2).split(",") if a.strip())
    fn_args[m.group(1)] = args
for r in by["function_grant"]:
    g, p = r["definition"].split(":")
    if g == "postgres":
        continue
    w(f"grant {p} on function public.{r['name']}({fn_args[r['name']]}) to {g};")

# --- realtime publication (structure only; no wal in the mirror) --------------------
pub = [r["name"] for r in by["realtime_publication"]]
w("create publication supabase_realtime for table " + ", ".join("public." + p for p in pub) + ";")

print("\n\n".join(out))
