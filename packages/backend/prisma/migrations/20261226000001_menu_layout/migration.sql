-- Additive display preference for the public customer menu.
-- Existing rows keep the current card grid unless the restaurant opts into list.
ALTER TABLE "Restaurant" ADD COLUMN IF NOT EXISTS "menuLayout" TEXT NOT NULL DEFAULT 'cards';
