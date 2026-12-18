-- Facts found in the live audit (2026-12-17) that the schema CSV cannot show.
-- Applied to the local mirror so it behaves like the live project.
alter view public.v_waiting_queue set (security_invoker = true);
grant update (full_name) on public.profiles to authenticated;
-- Supabase default privileges for objects created by postgres in public
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant execute on functions to public;
