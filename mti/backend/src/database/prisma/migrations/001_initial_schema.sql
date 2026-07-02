-- ============================================================
-- MTI – Initial Database Migration
-- Creates all tables, indexes, and constraints.
-- Run via: npm --workspace=backend run db:migrate
-- ============================================================

-- Extensions (also in init.sql but safe to run again)
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS postgis_topology;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── Enums ─────────────────────────────────────────────────────

CREATE TYPE "UserRole" AS ENUM ('RETAILER', 'WHOLESALER', 'SUPER_ADMIN');
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION', 'DEACTIVATED');
CREATE TYPE "TradeCreditStatus" AS ENUM (
  'PENDING', 'ACTIVE', 'SETTLED', 'OVERDUE', 'SOFT_LOCKED', 'DECLINED', 'CANCELLED'
);
CREATE TYPE "LedgerEntryType" AS ENUM ('DEBIT', 'CREDIT');
CREATE TYPE "LedgerCategory" AS ENUM (
  'TRADE_CREDIT_PRINCIPAL', 'TRADE_CREDIT_INTEREST', 'FACILITATION_FEE',
  'PLATFORM_REVENUE', 'SETTLEMENT_RECEIVED', 'WALLET_TRANSFER', 'DARAJA_FEE_ABSORPTION'
);
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'REVERSED');
CREATE TYPE "AuditAction" AS ENUM (
  'USER_REGISTERED', 'USER_LOGIN', 'USER_LOGOUT', 'PASSWORD_CHANGED',
  'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_COMPLETED',
  'TWO_FA_ENABLED', 'TWO_FA_DISABLED', 'TWO_FA_VERIFIED',
  'TRADE_CREDIT_REQUESTED', 'TRADE_CREDIT_APPROVED', 'TRADE_CREDIT_DECLINED', 'TRADE_CREDIT_CANCELLED',
  'SETTLEMENT_INITIATED', 'SETTLEMENT_COMPLETED', 'SETTLEMENT_FAILED',
  'MTI_SCORE_UPDATED', 'MTI_SCORE_OVERRIDDEN',
  'SOFT_LOCK_APPLIED', 'SOFT_LOCK_RELEASED', 'USER_SUSPENDED', 'USER_REACTIVATED',
  'CONFIG_UPDATED', 'WALLET_CREATED', 'WALLET_TRANSFER',
  'DARAJA_WEBHOOK_RECEIVED', 'DARAJA_STK_PUSH_INITIATED', 'TILL_VERIFIED'
);
CREATE TYPE "DarajaTransactionType" AS ENUM ('STK_PUSH', 'C2B', 'B2C');
CREATE TYPE "DarajaTransactionStatus" AS ENUM ('PENDING', 'SUCCESS', 'FAILED', 'TIMEOUT');
CREATE TYPE "TillVerificationStatus" AS ENUM ('UNVERIFIED', 'PENDING_VERIFICATION', 'VERIFIED', 'FAILED');
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'EMAIL', 'PUSH');

-- ── Users ──────────────────────────────────────────────────────
CREATE TABLE "users" (
  "id"                       UUID         NOT NULL DEFAULT uuid_generate_v4(),
  "email"                    TEXT         NOT NULL,
  "phone_number"             TEXT         NOT NULL,
  "password_hash"            TEXT         NOT NULL,
  "role"                     "UserRole"   NOT NULL,
  "status"                   "UserStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',

  "full_name"                TEXT         NOT NULL,
  "business_name"            TEXT,
  "county"                   TEXT         NOT NULL,
  "sub_county"               TEXT,
  "physical_address"         TEXT,

  -- Geolocation (raw floats; PostGIS geometry column added below)
  "latitude"                 DOUBLE PRECISION,
  "longitude"                DOUBLE PRECISION,

  "mti_score"                INTEGER      NOT NULL DEFAULT 50,
  "mti_score_updated_at"     TIMESTAMPTZ,

  "is_soft_locked"           BOOLEAN      NOT NULL DEFAULT FALSE,
  "soft_locked_at"           TIMESTAMPTZ,
  "soft_lock_reason"         TEXT,

  "interest_rate_percent"    DOUBLE PRECISION,

  "mpesa_phone_number"       TEXT,
  "till_number"              TEXT,
  "pochi_number"             TEXT,
  "till_verification_status" "TillVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "till_verified_at"         TIMESTAMPTZ,

  "two_fa_enabled"           BOOLEAN      NOT NULL DEFAULT FALSE,
  "two_fa_secret"            TEXT,        -- Application-layer encrypted

  "email_verified"           BOOLEAN      NOT NULL DEFAULT FALSE,
  "email_verified_at"        TIMESTAMPTZ,

  "created_at"               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  "updated_at"               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  "last_login_at"            TIMESTAMPTZ,
  "deleted_at"               TIMESTAMPTZ,

  CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- PostGIS geometry column for efficient spatial queries
SELECT AddGeometryColumn('public', 'users', 'geolocation', 4326, 'POINT', 2);

-- Spatial index for "Find Near Me" queries (ST_DWithin)
CREATE INDEX "users_geolocation_gist_idx" ON "users" USING GIST ("geolocation");

-- Standard indexes
CREATE UNIQUE INDEX "users_email_key"        ON "users" ("email");
CREATE UNIQUE INDEX "users_phone_number_key" ON "users" ("phone_number");
CREATE INDEX "users_role_idx"                ON "users" ("role");
CREATE INDEX "users_county_idx"              ON "users" ("county");
CREATE INDEX "users_mti_score_idx"           ON "users" ("mti_score");
CREATE INDEX "users_status_idx"              ON "users" ("status");
CREATE INDEX "users_created_at_idx"          ON "users" ("created_at");
CREATE INDEX "users_deleted_at_idx"          ON "users" ("deleted_at");
CREATE INDEX "users_role_status_county_idx"  ON "users" ("role", "status", "county");
CREATE INDEX "users_soft_locked_role_idx"    ON "users" ("is_soft_locked", "role");

-- ── Wallets ────────────────────────────────────────────────────
CREATE TABLE "wallets" (
  "id"             UUID        NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"        UUID        NOT NULL,
  "balance_paise"  BIGINT      NOT NULL DEFAULT 0,
  "currency"       TEXT        NOT NULL DEFAULT 'KES',
  "is_active"      BOOLEAN     NOT NULL DEFAULT TRUE,
  "created_at"     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"     TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "wallets_pkey"       PRIMARY KEY ("id"),
  CONSTRAINT "wallets_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX "wallets_user_id_key" ON "wallets" ("user_id");
CREATE INDEX "wallets_is_active_idx"      ON "wallets" ("is_active");

-- ── Trade Credits ──────────────────────────────────────────────
CREATE TABLE "trade_credits" (
  "id"                     UUID               NOT NULL DEFAULT uuid_generate_v4(),
  "retailer_id"            UUID               NOT NULL,
  "wholesaler_id"          UUID               NOT NULL,

  "principal_paise"        BIGINT             NOT NULL,
  "interest_rate_percent"  DOUBLE PRECISION   NOT NULL,
  "interest_paise"         BIGINT             NOT NULL DEFAULT 0,
  "facilitation_fee_paise" BIGINT             NOT NULL,
  "total_due_paise"        BIGINT             NOT NULL,

  "status"                 "TradeCreditStatus" NOT NULL DEFAULT 'PENDING',

  "requested_at"           TIMESTAMPTZ        NOT NULL DEFAULT NOW(),
  "approved_at"            TIMESTAMPTZ,
  "disbursed_at"           TIMESTAMPTZ,
  "due_date_at"            TIMESTAMPTZ,
  "settled_at"             TIMESTAMPTZ,
  "overdue_at"             TIMESTAMPTZ,

  "goods_description"      TEXT,
  "decline_reason"         TEXT,
  "cancel_reason"          TEXT,
  "settlement_mpesa_ref"   TEXT,

  "created_at"             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"             TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "trade_credits_pkey"         PRIMARY KEY ("id"),
  CONSTRAINT "trade_credits_retailer_fk"  FOREIGN KEY ("retailer_id")  REFERENCES "users" ("id"),
  CONSTRAINT "trade_credits_wholesaler_fk" FOREIGN KEY ("wholesaler_id") REFERENCES "users" ("id"),

  -- Business rule: a retailer cannot be their own wholesaler
  CONSTRAINT "trade_credits_different_parties" CHECK ("retailer_id" <> "wholesaler_id"),

  -- Amounts must be positive
  CONSTRAINT "trade_credits_principal_positive"    CHECK ("principal_paise" > 0),
  CONSTRAINT "trade_credits_interest_rate_range"   CHECK ("interest_rate_percent" BETWEEN 1 AND 15),
  CONSTRAINT "trade_credits_interest_nonnegative"  CHECK ("interest_paise" >= 0),
  CONSTRAINT "trade_credits_fee_positive"          CHECK ("facilitation_fee_paise" > 0),
  CONSTRAINT "trade_credits_total_due_positive"    CHECK ("total_due_paise" > 0)
);

CREATE INDEX "trade_credits_retailer_id_idx"             ON "trade_credits" ("retailer_id");
CREATE INDEX "trade_credits_wholesaler_id_idx"           ON "trade_credits" ("wholesaler_id");
CREATE INDEX "trade_credits_status_idx"                  ON "trade_credits" ("status");
CREATE INDEX "trade_credits_created_at_idx"              ON "trade_credits" ("created_at");
CREATE INDEX "trade_credits_due_date_at_idx"             ON "trade_credits" ("due_date_at");
CREATE INDEX "trade_credits_settled_at_idx"              ON "trade_credits" ("settled_at");
CREATE INDEX "trade_credits_retailer_status_due_idx"     ON "trade_credits" ("retailer_id", "status", "due_date_at");
CREATE INDEX "trade_credits_retailer_status_idx"         ON "trade_credits" ("retailer_id", "status");
CREATE INDEX "trade_credits_wholesaler_status_settled_idx" ON "trade_credits" ("wholesaler_id", "status", "settled_at");

-- ── Settlements ────────────────────────────────────────────────
CREATE TABLE "settlements" (
  "id"                    UUID             NOT NULL DEFAULT uuid_generate_v4(),
  "trade_credit_id"       UUID             NOT NULL,

  "total_amount_paise"    BIGINT           NOT NULL,
  "principal_paise"       BIGINT           NOT NULL,
  "interest_total_paise"  BIGINT           NOT NULL,
  "wholesaler_share_paise" BIGINT          NOT NULL,
  "platform_share_paise"  BIGINT           NOT NULL,
  "facilitation_fee_paise" BIGINT          NOT NULL,
  "daraja_fee_paise"      BIGINT           NOT NULL DEFAULT 0,

  "status"                "SettlementStatus" NOT NULL DEFAULT 'PENDING',

  "mpesa_transaction_id"  TEXT,
  "mpesa_receipt_number"  TEXT,
  "mpesa_phone_number"    TEXT,

  "initiated_at"          TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  "completed_at"          TIMESTAMPTZ,
  "failed_at"             TIMESTAMPTZ,
  "failure_reason"        TEXT,

  "created_at"            TIMESTAMPTZ      NOT NULL DEFAULT NOW(),
  "updated_at"            TIMESTAMPTZ      NOT NULL DEFAULT NOW(),

  CONSTRAINT "settlements_pkey"             PRIMARY KEY ("id"),
  CONSTRAINT "settlements_trade_credit_fk"  FOREIGN KEY ("trade_credit_id") REFERENCES "trade_credits" ("id"),

  -- Amounts must be consistent
  CONSTRAINT "settlements_split_adds_up" CHECK (
    "wholesaler_share_paise" + "platform_share_paise" = "principal_paise" + "interest_total_paise"
  )
);

CREATE UNIQUE INDEX "settlements_trade_credit_id_key" ON "settlements" ("trade_credit_id");
CREATE INDEX "settlements_status_idx"                 ON "settlements" ("status");
CREATE INDEX "settlements_mpesa_tx_id_idx"            ON "settlements" ("mpesa_transaction_id");
CREATE INDEX "settlements_completed_at_idx"           ON "settlements" ("completed_at");

-- ── Double-Entry Ledger ────────────────────────────────────────
CREATE TABLE "ledger_entries" (
  "id"               UUID             NOT NULL DEFAULT uuid_generate_v4(),
  "trade_credit_id"  UUID,
  "settlement_id"    UUID,
  "debit_wallet_id"  UUID             NOT NULL,
  "credit_wallet_id" UUID             NOT NULL,
  "amount_paise"     BIGINT           NOT NULL,
  "currency"         TEXT             NOT NULL DEFAULT 'KES',
  "entry_type"       "LedgerEntryType" NOT NULL,
  "category"         "LedgerCategory" NOT NULL,
  "description"      TEXT             NOT NULL,
  "reference_id"     TEXT,
  "idempotency_key"  TEXT             NOT NULL,
  "created_at"       TIMESTAMPTZ      NOT NULL DEFAULT NOW(),

  CONSTRAINT "ledger_entries_pkey"            PRIMARY KEY ("id"),
  CONSTRAINT "ledger_entries_trade_credit_fk" FOREIGN KEY ("trade_credit_id") REFERENCES "trade_credits" ("id"),
  CONSTRAINT "ledger_entries_settlement_fk"   FOREIGN KEY ("settlement_id")   REFERENCES "settlements"   ("id"),
  CONSTRAINT "ledger_entries_debit_wallet_fk" FOREIGN KEY ("debit_wallet_id") REFERENCES "wallets"       ("id"),
  CONSTRAINT "ledger_entries_credit_wallet_fk" FOREIGN KEY ("credit_wallet_id") REFERENCES "wallets"     ("id"),

  CONSTRAINT "ledger_entries_amount_positive"     CHECK ("amount_paise" > 0),
  CONSTRAINT "ledger_entries_wallets_different"   CHECK ("debit_wallet_id" <> "credit_wallet_id")
);

CREATE UNIQUE INDEX "ledger_entries_idempotency_key"  ON "ledger_entries" ("idempotency_key");
CREATE INDEX "ledger_entries_trade_credit_id_idx"     ON "ledger_entries" ("trade_credit_id");
CREATE INDEX "ledger_entries_settlement_id_idx"       ON "ledger_entries" ("settlement_id");
CREATE INDEX "ledger_entries_debit_wallet_id_idx"     ON "ledger_entries" ("debit_wallet_id");
CREATE INDEX "ledger_entries_credit_wallet_id_idx"    ON "ledger_entries" ("credit_wallet_id");
CREATE INDEX "ledger_entries_category_idx"            ON "ledger_entries" ("category");
CREATE INDEX "ledger_entries_created_at_idx"          ON "ledger_entries" ("created_at");

-- ── MTI Score History ──────────────────────────────────────────
CREATE TABLE "mti_score_history" (
  "id"              UUID        NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"         UUID        NOT NULL,
  "previous_score"  INTEGER     NOT NULL,
  "new_score"       INTEGER     NOT NULL,
  "delta"           INTEGER     NOT NULL,
  "reason"          TEXT        NOT NULL,
  "trade_credit_id" UUID,
  "overridden_by"   UUID,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "mti_score_history_pkey"    PRIMARY KEY ("id"),
  CONSTRAINT "mti_score_history_user_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id"),

  -- Scores must be in valid range
  CONSTRAINT "mti_score_previous_range" CHECK ("previous_score" BETWEEN 0 AND 100),
  CONSTRAINT "mti_score_new_range"       CHECK ("new_score"      BETWEEN 0 AND 100)
);

CREATE INDEX "mti_score_history_user_id_idx"          ON "mti_score_history" ("user_id");
CREATE INDEX "mti_score_history_created_at_idx"       ON "mti_score_history" ("created_at");
CREATE INDEX "mti_score_history_user_created_at_idx"  ON "mti_score_history" ("user_id", "created_at");

-- ── Password Resets ────────────────────────────────────────────
CREATE TABLE "password_resets" (
  "id"          UUID        NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"     UUID        NOT NULL,
  "token_hash"  TEXT        NOT NULL,
  "expires_at"  TIMESTAMPTZ NOT NULL,
  "used_at"     TIMESTAMPTZ,
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "password_resets_pkey"    PRIMARY KEY ("id"),
  CONSTRAINT "password_resets_user_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
);

CREATE UNIQUE INDEX "password_resets_token_hash_key" ON "password_resets" ("token_hash");
CREATE INDEX "password_resets_user_id_idx"            ON "password_resets" ("user_id");
CREATE INDEX "password_resets_expires_at_idx"         ON "password_resets" ("expires_at");

-- ── Daraja Transactions ────────────────────────────────────────
CREATE TABLE "daraja_transactions" (
  "id"                   UUID                      NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"              UUID                      NOT NULL,
  "transaction_type"     "DarajaTransactionType"   NOT NULL,
  "status"               "DarajaTransactionStatus" NOT NULL DEFAULT 'PENDING',
  "phone_number"         TEXT                      NOT NULL,
  "amount_paise"         BIGINT                    NOT NULL,
  "merchant_request_id"  TEXT,
  "checkout_request_id"  TEXT,
  "mpesa_receipt_number" TEXT,
  "raw_callback_payload" JSONB,
  "idempotency_key"      TEXT                      NOT NULL,
  "retry_count"          INTEGER                   NOT NULL DEFAULT 0,
  "last_retry_at"        TIMESTAMPTZ,
  "initiated_at"         TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
  "completed_at"         TIMESTAMPTZ,
  "failed_at"            TIMESTAMPTZ,
  "failure_reason"       TEXT,
  "created_at"           TIMESTAMPTZ               NOT NULL DEFAULT NOW(),
  "updated_at"           TIMESTAMPTZ               NOT NULL DEFAULT NOW(),

  CONSTRAINT "daraja_transactions_pkey"    PRIMARY KEY ("id"),
  CONSTRAINT "daraja_transactions_user_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id")
);

CREATE UNIQUE INDEX "daraja_transactions_idempotency_key" ON "daraja_transactions" ("idempotency_key");
CREATE INDEX "daraja_transactions_user_id_idx"            ON "daraja_transactions" ("user_id");
CREATE INDEX "daraja_transactions_status_idx"             ON "daraja_transactions" ("status");
CREATE INDEX "daraja_transactions_type_idx"               ON "daraja_transactions" ("transaction_type");
CREATE INDEX "daraja_transactions_mpesa_receipt_idx"      ON "daraja_transactions" ("mpesa_receipt_number");
CREATE INDEX "daraja_transactions_checkout_id_idx"        ON "daraja_transactions" ("checkout_request_id");
CREATE INDEX "daraja_transactions_created_at_idx"         ON "daraja_transactions" ("created_at");

-- ── Audit Logs ─────────────────────────────────────────────────
CREATE TABLE "audit_logs" (
  "id"              UUID          NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"         UUID,
  "target_user_id"  UUID,
  "trade_credit_id" UUID,
  "action"          "AuditAction" NOT NULL,
  "description"     TEXT          NOT NULL,
  "metadata"        JSONB,
  "ip_address"      TEXT,
  "user_agent"      TEXT,
  "created_at"      TIMESTAMPTZ   NOT NULL DEFAULT NOW(),

  CONSTRAINT "audit_logs_pkey"    PRIMARY KEY ("id"),
  CONSTRAINT "audit_logs_user_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id")
);

CREATE INDEX "audit_logs_user_id_idx"          ON "audit_logs" ("user_id");
CREATE INDEX "audit_logs_target_user_id_idx"   ON "audit_logs" ("target_user_id");
CREATE INDEX "audit_logs_action_idx"           ON "audit_logs" ("action");
CREATE INDEX "audit_logs_created_at_idx"       ON "audit_logs" ("created_at");
CREATE INDEX "audit_logs_trade_credit_id_idx"  ON "audit_logs" ("trade_credit_id");
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs" ("action", "created_at");

-- ── Global Config ──────────────────────────────────────────────
CREATE TABLE "global_config" (
  "id"          UUID        NOT NULL DEFAULT uuid_generate_v4(),
  "key"         TEXT        NOT NULL,
  "value"       TEXT        NOT NULL,
  "description" TEXT        NOT NULL,
  "updated_by"  UUID,
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at"  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "global_config_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "global_config_key_key" ON "global_config" ("key");
CREATE INDEX "global_config_key_idx"         ON "global_config" ("key");

-- ── Notifications ──────────────────────────────────────────────
CREATE TABLE "notifications" (
  "id"         UUID                  NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"    UUID                  NOT NULL,
  "channel"    "NotificationChannel" NOT NULL,
  "title"      TEXT                  NOT NULL,
  "body"       TEXT                  NOT NULL,
  "is_read"    BOOLEAN               NOT NULL DEFAULT FALSE,
  "read_at"    TIMESTAMPTZ,
  "metadata"   JSONB,
  "created_at" TIMESTAMPTZ           NOT NULL DEFAULT NOW(),

  CONSTRAINT "notifications_pkey"    PRIMARY KEY ("id"),
  CONSTRAINT "notifications_user_fk" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE
);

CREATE INDEX "notifications_user_id_idx"         ON "notifications" ("user_id");
CREATE INDEX "notifications_is_read_idx"         ON "notifications" ("is_read");
CREATE INDEX "notifications_created_at_idx"      ON "notifications" ("created_at");
CREATE INDEX "notifications_user_is_read_idx"    ON "notifications" ("user_id", "is_read");

-- ── Refresh Tokens ─────────────────────────────────────────────
CREATE TABLE "refresh_tokens" (
  "id"            UUID        NOT NULL DEFAULT uuid_generate_v4(),
  "user_id"       UUID        NOT NULL,
  "token_hash"    TEXT        NOT NULL,
  "expires_at"    TIMESTAMPTZ NOT NULL,
  "revoked_at"    TIMESTAMPTZ,
  "revoke_reason" TEXT,
  "ip_address"    TEXT,
  "user_agent"    TEXT,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens" ("token_hash");
CREATE INDEX "refresh_tokens_user_id_idx"            ON "refresh_tokens" ("user_id");
CREATE INDEX "refresh_tokens_expires_at_idx"         ON "refresh_tokens" ("expires_at");

-- ── PostGIS Helper Functions ────────────────────────────────────

-- Function: get wholesalers within radius_km of a point
CREATE OR REPLACE FUNCTION get_wholesalers_near(
  p_latitude   DOUBLE PRECISION,
  p_longitude  DOUBLE PRECISION,
  p_radius_km  DOUBLE PRECISION
)
RETURNS TABLE (
  user_id       UUID,
  full_name     TEXT,
  business_name TEXT,
  county        TEXT,
  mti_score     INTEGER,
  latitude      DOUBLE PRECISION,
  longitude     DOUBLE PRECISION,
  distance_m    DOUBLE PRECISION
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id          AS user_id,
    u.full_name,
    u.business_name,
    u.county,
    u.mti_score,
    u.latitude,
    u.longitude,
    ST_Distance(
      u.geolocation::geography,
      ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography
    ) AS distance_m
  FROM users u
  WHERE
    u.role = 'WHOLESALER'
    AND u.status = 'ACTIVE'
    AND u.deleted_at IS NULL
    AND u.geolocation IS NOT NULL
    AND ST_DWithin(
      u.geolocation::geography,
      ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326)::geography,
      p_radius_km * 1000  -- Convert km to metres
    )
  ORDER BY distance_m ASC;
END;
$$ LANGUAGE plpgsql STABLE;

-- Function: update geolocation for a user
CREATE OR REPLACE FUNCTION update_user_geolocation(
  p_user_id   UUID,
  p_latitude  DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION
)
RETURNS VOID AS $$
BEGIN
  UPDATE users
  SET
    latitude    = p_latitude,
    longitude   = p_longitude,
    geolocation = ST_SetSRID(ST_MakePoint(p_longitude, p_latitude), 4326),
    updated_at  = NOW()
  WHERE id = p_user_id;
END;
$$ LANGUAGE plpgsql;

-- ── Seed: Global Config Defaults ───────────────────────────────
INSERT INTO "global_config" ("key", "value", "description") VALUES
  ('fee_tier_1_max_paise',     '1000000',  'Maximum principal (paise) for KES 59 facilitation fee tier'),
  ('fee_tier_1_fee_paise',     '5900',     'Facilitation fee (paise) for tier 1 (≤ KES 10,000)'),
  ('fee_tier_2_max_paise',     '5000000',  'Maximum principal (paise) for KES 150 facilitation fee tier'),
  ('fee_tier_2_fee_paise',     '15000',    'Facilitation fee (paise) for tier 2 (KES 10,001–50,000)'),
  ('fee_tier_3_fee_paise',     '50000',    'Facilitation fee (paise) for tier 3 (> KES 50,000)'),
  ('interest_split_wholesaler_pct', '70',  'Percentage of interest paid to wholesaler'),
  ('interest_split_platform_pct',   '30',  'Percentage of interest retained by platform'),
  ('mti_score_base',           '50',       'Base MTI score for new retailers'),
  ('mti_score_on_time_bonus',  '5',        'Score bonus for on-time settlement'),
  ('mti_score_late_penalty',   '10',       'Score penalty for late settlement (> 18 days)'),
  ('mti_overdue_threshold_days', '18',     'Days after due date before a credit is considered overdue for scoring'),
  ('trade_credit_default_term_days', '30', 'Default number of days for a trade credit term'),
  ('min_interest_rate_percent', '1',       'Minimum interest rate a wholesaler can set'),
  ('max_interest_rate_percent', '15',      'Maximum interest rate a wholesaler can set'),
  ('daraja_stk_ping_amount_paise', '100',  'Amount (paise) for KES 1 Till verification STK push')
ON CONFLICT ("key") DO NOTHING;

-- ── Update trigger for updated_at ──────────────────────────────
CREATE OR REPLACE FUNCTION trigger_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply to all tables with updated_at
DO $$ DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'wallets', 'trade_credits', 'settlements',
    'daraja_transactions', 'global_config', 'notifications'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER set_updated_at BEFORE UPDATE ON %I
       FOR EACH ROW EXECUTE FUNCTION trigger_set_updated_at()',
      t
    );
  END LOOP;
END $$;
