-- ============================================================
-- MTI – PostgreSQL Initialisation Script
-- Runs once when the container is first created.
-- ============================================================

-- Enable PostGIS extension for geospatial queries
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Enable pgcrypto for field-level encryption helpers
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Verify extensions
DO $$
BEGIN
  RAISE NOTICE 'PostGIS version: %', PostGIS_Version();
  RAISE NOTICE 'UUID-OSSP loaded: %', (SELECT extname FROM pg_extension WHERE extname = 'uuid-ossp');
END$$;
