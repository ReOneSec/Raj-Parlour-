-- Migration 002 — sign-in + multiple reminders.
-- Run AFTER 001 (db/schema.sql) on an existing database. A fresh install
-- gets these changes from db/schema.sql directly, so this file is only
-- for databases created before 2026-12-07.
--
-- 1. Bookings record the signed-in user (Supabase Auth user id).
--    NULL for legacy guest bookings. There is deliberately NO local
--    users table — Supabase Auth owns auth.users.
-- 2. The reminder queue gains the 1-hour reminder kind.

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_id UUID;
CREATE INDEX IF NOT EXISTS bookings_user_idx ON bookings (user_id);

-- The kind CHECK constraint's system name comes from the original
-- schema; drop it by name if present, then re-add with reminder_1h.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'notifications_kind_check'
      AND conrelid = 'notifications'::regclass
  ) THEN
    ALTER TABLE notifications DROP CONSTRAINT notifications_kind_check;
  END IF;
END $$;
ALTER TABLE notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind IN ('confirmation', 'reminder_24h', 'reminder_3h', 'reminder_1h', 'salon_alert'));
