-- PostgreSQL's existing unique index continues to enforce uniqueness for
-- non-null addresses while allowing multiple users without an email address.
ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;
