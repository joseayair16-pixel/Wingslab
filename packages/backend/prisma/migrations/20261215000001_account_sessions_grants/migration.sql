-- The runtime application role is separate from the migration owner. Without
-- these grants every session read/write fails closed with 503.
GRANT SELECT, INSERT, UPDATE, DELETE ON "AccountSession" TO wingslab_local;
