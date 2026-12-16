-- The application role writes Restaurant state; the history trigger records
-- those transitions in this table using the application connection.
-- Local development uses a separate role. In Railway, migrations run as the
-- runtime role that owns the table, so this optional local grant must not make
-- the production migration depend on a development-only role.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wingslab_local') THEN
        GRANT SELECT, INSERT, UPDATE ON "RestaurantOperationalInterval" TO wingslab_local;
        GRANT USAGE, SELECT ON SEQUENCE "RestaurantOperationalInterval_id_seq" TO wingslab_local;
    END IF;
END
$$;
