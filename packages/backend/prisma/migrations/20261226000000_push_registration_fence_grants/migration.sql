-- Local development applies migrations as wingslab_owner while the backend
-- connects as wingslab_local, so the fence table needs explicit grants there.
-- Railway runs migrations as the runtime role that owns the table, so the
-- guarded local grant is a no-op in production and never creates roles.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wingslab_local') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PushRegistrationFence" TO wingslab_local;
    END IF;
END
$$;
