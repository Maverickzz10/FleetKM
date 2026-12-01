-- Enable PostgreSQL Row-Level Security (RLS) across all FleetKM tables and lock down
-- public/client roles (such as Supabase anon/authenticated Data API roles) while
-- preserving full server-side backend access.

DO $$
DECLARE
  tbl text;
  app_tables text[] := ARRAY[
    'users',
    'sessions',
    'settings',
    'vehicles',
    'trips',
    'correction_requests',
    'audit_logs'
  ];
BEGIN
  -- Revoke default PUBLIC and Supabase Data API role access on schema and tables if those roles exist.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA public FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA public FROM authenticated';
  END IF;

  FOREACH tbl IN ARRAY app_tables LOOP
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tbl);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', tbl);
      EXECUTE format('DROP POLICY IF EXISTS deny_anon_all ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY deny_anon_all ON public.%I FOR ALL TO anon USING (false) WITH CHECK (false)',
        tbl
      );
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', tbl);
      EXECUTE format('DROP POLICY IF EXISTS deny_authenticated_all ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY deny_authenticated_all ON public.%I FOR ALL TO authenticated USING (false) WITH CHECK (false)',
        tbl
      );
    END IF;

    -- Keep Cloud SQL least-privilege app role working when it is not the table owner.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_studio_app_user') THEN
      EXECUTE format('DROP POLICY IF EXISTS backend_app_user_all ON public.%I', tbl);
      EXECUTE format(
        'CREATE POLICY backend_app_user_all ON public.%I FOR ALL TO ai_studio_app_user USING (true) WITH CHECK (true)',
        tbl
      );
    END IF;
  END LOOP;
END
$$;
