-- ============================================================
-- MTI Migration 0001 – Initial Schema + PostGIS Setup
-- ============================================================
-- This migration is managed by Prisma Migrate.
-- The PostGIS geolocation column is added via raw SQL here
-- because Prisma does not yet natively support geography types.
-- ============================================================

-- Extensions (also set in init.sql but idempotent)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── Add PostGIS geography column to users ─────────────────────
-- This runs AFTER Prisma creates the users table.
-- The column stores lat/lng as a PostGIS geography point (SRID 4326 = WGS84).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS geolocation geography(Point, 4326);

-- ── Spatial index for "Find Near Me" queries ─────────────────
-- ST_DWithin uses this index to efficiently find nearby users.
CREATE INDEX IF NOT EXISTS idx_users_geolocation
  ON users USING GIST (geolocation);

-- ── Function: sync lat/lng columns → geolocation point ────────
-- Triggered automatically whenever latitude or longitude is updated.
CREATE OR REPLACE FUNCTION sync_user_geolocation()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.latitude IS NOT NULL AND NEW.longitude IS NOT NULL THEN
    NEW.geolocation = ST_SetSRID(
      ST_MakePoint(NEW.longitude, NEW.latitude),
      4326
    )::geography;
  ELSE
    NEW.geolocation = NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach trigger to users table
DROP TRIGGER IF EXISTS trg_sync_user_geolocation ON users;
CREATE TRIGGER trg_sync_user_geolocation
  BEFORE INSERT OR UPDATE OF latitude, longitude
  ON users
  FOR EACH ROW
  EXECUTE FUNCTION sync_user_geolocation();

-- ── Helper function: find wholesalers within radius ───────────
-- Usage: SELECT * FROM find_wholesalers_near(lat, lng, radius_km)
CREATE OR REPLACE FUNCTION find_wholesalers_near(
  p_latitude  DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION,
  p_radius_km DOUBLE PRECISION DEFAULT 10.0
)
RETURNS TABLE (
  id               UUID,
  business_name    VARCHAR,
  county           VARCHAR,
  mti_score        INTEGER,
  latitude         DOUBLE PRECISION,
  longitude        DOUBLE PRECISION,
  distance_km      DOUBLE PRECISION
) AS $$
DECLARE
  origin geography := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.business_name,
    u.county,
    u.mti_score,
    u.latitude,
    u.longitude,
    ROUND(
      (ST_Distance(u.geolocation, origin) / 1000.0)::NUMERIC,
      2
    )::DOUBLE PRECISION AS distance_km
  FROM users u
  WHERE
    u.role    = 'WHOLESALER'
    AND u.status = 'ACTIVE'
    AND u.geolocation IS NOT NULL
    AND ST_DWithin(u.geolocation, origin, p_radius_km * 1000)
  ORDER BY u.geolocation <-> origin;
END;
$$ LANGUAGE plpgsql STABLE;

-- ── Helper function: find retailers within radius ─────────────
CREATE OR REPLACE FUNCTION find_retailers_near(
  p_latitude  DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION,
  p_radius_km DOUBLE PRECISION DEFAULT 10.0
)
RETURNS TABLE (
  id               UUID,
  business_name    VARCHAR,
  county           VARCHAR,
  mti_score        INTEGER,
  latitude         DOUBLE PRECISION,
  longitude        DOUBLE PRECISION,
  distance_km      DOUBLE PRECISION
) AS $$
DECLARE
  origin geography := ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography;
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.business_name,
    u.county,
    u.mti_score,
    u.latitude,
    u.longitude,
    ROUND(
      (ST_Distance(u.geolocation, origin) / 1000.0)::NUMERIC,
      2
    )::DOUBLE PRECISION AS distance_km
  FROM users u
  WHERE
    u.role    = 'RETAILER'
    AND u.status = 'ACTIVE'
    AND u.geolocation IS NOT NULL
    AND ST_DWithin(u.geolocation, origin, p_radius_km * 1000)
  ORDER BY u.geolocation <-> origin;
END;
$$ LANGUAGE plpgsql STABLE;

-- ── Composite indexes not covered by Prisma schema ───────────
-- These indexes are added here for query patterns identified in analysis.

-- Ledger reconciliation: find all entries for a wallet in date range
CREATE INDEX IF NOT EXISTS idx_ledger_wallet_date
  ON ledger_entries (wallet_id, entry_date DESC);

-- Admin: recent audit logs by action type
CREATE INDEX IF NOT EXISTS idx_audit_action_date
  ON audit_logs (action, created_at DESC);

-- Cron job: find overdue trade credits efficiently
CREATE INDEX IF NOT EXISTS idx_trade_credits_overdue_check
  ON trade_credits (status, due_date)
  WHERE status IN ('ACTIVE', 'OVERDUE');

-- ── Seed Global Config defaults ───────────────────────────────
INSERT INTO global_config (id, key, value, description, created_at, updated_at)
VALUES
  (uuid_generate_v4(), 'PLATFORM_NAME',        '"MTI – Merchant Trust-Link"',          'Platform display name',                           NOW(), NOW()),
  (uuid_generate_v4(), 'FACILITATION_FEE_T1',  '{"maxAmount":10000,"feePaisa":5900}',  'Fee tier 1: goods ≤ KES 10,000 → KES 59',         NOW(), NOW()),
  (uuid_generate_v4(), 'FACILITATION_FEE_T2',  '{"maxAmount":50000,"feePaisa":15000}', 'Fee tier 2: KES 10,001–50,000 → KES 150',         NOW(), NOW()),
  (uuid_generate_v4(), 'FACILITATION_FEE_T3',  '{"maxAmount":null,"feePaisa":50000}',  'Fee tier 3: KES >50,000 → KES 500',               NOW(), NOW()),
  (uuid_generate_v4(), 'INTEREST_SPLIT_WHOLESALER_PCT', '"70"',                        'Wholesaler share of interest (%)',                  NOW(), NOW()),
  (uuid_generate_v4(), 'INTEREST_SPLIT_PLATFORM_PCT',   '"30"',                        'Platform share of interest (%)',                    NOW(), NOW()),
  (uuid_generate_v4(), 'MTI_SCORE_BASE',        '"50"',                                'Starting MTI score for new retailers',              NOW(), NOW()),
  (uuid_generate_v4(), 'MTI_SCORE_ON_TIME_BONUS', '"5"',                               'MTI score bonus for on-time settlement',            NOW(), NOW()),
  (uuid_generate_v4(), 'MTI_SCORE_LATE_PENALTY', '"10"',                               'MTI score penalty for late settlement (>18 days)', NOW(), NOW()),
  (uuid_generate_v4(), 'OVERDUE_THRESHOLD_DAYS', '"18"',                               'Days overdue before soft-lock triggers',            NOW(), NOW()),
  (uuid_generate_v4(), 'DARAJA_VERIFICATION_AMOUNT_PAISA', '"100"',                    'KES 1 ping for Till/Pochi verification',            NOW(), NOW()),
  (uuid_generate_v4(), 'SUPPORT_EMAIL',         '"support@mti.co.ke"',                 'Customer support email address',                    NOW(), NOW()),
  (uuid_generate_v4(), 'SUPPORT_PHONE',         '"+254700000000"',                     'Customer support phone number',                     NOW(), NOW())
ON CONFLICT (key) DO NOTHING;
