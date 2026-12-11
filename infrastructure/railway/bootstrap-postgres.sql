-- One-time bootstrap for a BRAND-NEW, dedicated Railway PostgreSQL database.
-- Run as its database administrator with psql variables supplied out-of-band:
--   app_role, app_password, instance_id, database_name
-- This deliberately does not create business tables or run Prisma migrations.
\set ON_ERROR_STOP on

CREATE ROLE :"app_role" LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

CREATE SCHEMA wingslab_identity;
CREATE TABLE wingslab_identity.runtime (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  instance_id uuid NOT NULL
);
INSERT INTO wingslab_identity.runtime (instance_id) VALUES (:'instance_id');

REVOKE ALL ON SCHEMA wingslab_identity FROM PUBLIC;
REVOKE ALL ON TABLE wingslab_identity.runtime FROM PUBLIC;
GRANT USAGE ON SCHEMA wingslab_identity TO :"app_role";
GRANT SELECT ON TABLE wingslab_identity.runtime TO :"app_role";
GRANT CONNECT ON DATABASE :"database_name" TO :"app_role";
GRANT USAGE, CREATE ON SCHEMA public TO :"app_role";
