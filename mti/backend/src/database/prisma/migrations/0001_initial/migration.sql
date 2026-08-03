-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('RETAILER', 'WHOLESALER', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "TradeCreditStatus" AS ENUM ('PENDING', 'ACTIVE', 'SETTLED', 'OVERDUE', 'SOFT_LOCKED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerCategory" AS ENUM ('TRADE_CREDIT_PRINCIPAL', 'INTEREST', 'FACILITATION_FEE', 'SETTLEMENT_PRINCIPAL', 'SETTLEMENT_INTEREST', 'PLATFORM_FEE_INCOME', 'WHOLESALER_INCOME', 'DARAJA_FEE_ABSORPTION', 'WALLET_TRANSFER');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('USER_REGISTERED', 'USER_LOGIN', 'USER_LOGOUT', 'USER_LOGIN_FAILED', 'PASSWORD_CHANGED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET_COMPLETED', 'TWO_FA_ENABLED', 'TWO_FA_DISABLED', 'TWO_FA_VERIFIED', 'TOKEN_REVOKED', 'TRADE_CREDIT_REQUESTED', 'TRADE_CREDIT_APPROVED', 'TRADE_CREDIT_DECLINED', 'TRADE_CREDIT_CANCELLED', 'TRADE_CREDIT_SETTLED', 'TRADE_CREDIT_OVERDUE_FLAGGED', 'MTI_SCORE_OVERRIDE', 'USER_SUSPENDED', 'USER_REINSTATED', 'GLOBAL_CONFIG_UPDATED', 'ADMIN_VIEWED_USER', 'ADMIN_VIEWED_LEDGER', 'DARAJA_STK_PUSH_INITIATED', 'DARAJA_STK_PUSH_SUCCESS', 'DARAJA_STK_PUSH_FAILED', 'TILL_VERIFIED', 'SETTLEMENT_RECEIVED', 'SETTLEMENT_RECONCILED', 'WALLET_CREDITED', 'WALLET_DEBITED');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "email" VARCHAR(255) NOT NULL,
    "phoneNumber" VARCHAR(20) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "fullName" VARCHAR(255) NOT NULL,
    "businessName" VARCHAR(255) NOT NULL,
    "county" VARCHAR(100) NOT NULL,
    "subCounty" VARCHAR(100),
    "ward" VARCHAR(100),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "mpesaTillNumber" VARCHAR(20),
    "mpesaPochiNumber" VARCHAR(20),
    "tillVerified" BOOLEAN NOT NULL DEFAULT false,
    "pochiVerified" BOOLEAN NOT NULL DEFAULT false,
    "mtiScore" INTEGER NOT NULL DEFAULT 50,
    "mtiScoreUpdatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "twoFaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "twoFaSecret" TEXT,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "emailVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "lastLoginAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retailer_profiles" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "businessType" VARCHAR(100),
    "yearsInOperation" INTEGER,
    "averageMonthlySales" DOUBLE PRECISION,
    "activeTradeCredits" INTEGER NOT NULL DEFAULT 0,
    "softLockActive" BOOLEAN NOT NULL DEFAULT false,
    "softLockSince" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retailer_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wholesaler_profiles" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "preferredInterestRateMin" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    "preferredInterestRateMax" DOUBLE PRECISION NOT NULL DEFAULT 5.0,
    "maxCreditAmountPerRetailer" DOUBLE PRECISION,
    "autoApproveUnderScore" INTEGER,
    "businessCategory" VARCHAR(100),
    "totalActiveRetailers" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wholesaler_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "balancePaisa" BIGINT NOT NULL DEFAULT 0,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'KES',
    "ledgerBalancePaisa" BIGINT NOT NULL DEFAULT 0,
    "lockedPaisa" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trade_credits" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "retailerId" UUID NOT NULL,
    "wholesalerId" UUID NOT NULL,
    "principalPaisa" BIGINT NOT NULL,
    "interestRatePct" DOUBLE PRECISION NOT NULL,
    "interestPaisa" BIGINT NOT NULL DEFAULT 0,
    "facilitationFeePaisa" BIGINT NOT NULL DEFAULT 0,
    "totalDuePaisa" BIGINT NOT NULL DEFAULT 0,
    "status" "TradeCreditStatus" NOT NULL DEFAULT 'PENDING',
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedAt" TIMESTAMP(3),
    "dueDate" TIMESTAMP(3),
    "settledAt" TIMESTAMP(3),
    "overdueAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "declinedReason" TEXT,
    "retailerMtiScoreAtRequest" INTEGER NOT NULL,
    "creditPeriodDays" INTEGER NOT NULL DEFAULT 30,
    "mpesaReceiptNumber" VARCHAR(50),
    "goodsDescription" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "trade_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlements" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "tradeCreditId" UUID NOT NULL,
    "retailerId" UUID NOT NULL,
    "wholesalerId" UUID NOT NULL,
    "amountPaisa" BIGINT NOT NULL,
    "principalPortionPaisa" BIGINT NOT NULL,
    "interestPortionPaisa" BIGINT NOT NULL,
    "wholesalerSharePaisa" BIGINT NOT NULL,
    "platformSharePaisa" BIGINT NOT NULL,
    "facilitationFeePaisa" BIGINT NOT NULL,
    "mpesaReceiptNumber" VARCHAR(50) NOT NULL,
    "mpesaTransactionDate" TIMESTAMP(3) NOT NULL,
    "payerPhoneNumber" VARCHAR(20) NOT NULL,
    "darajaFeePaisa" BIGINT NOT NULL DEFAULT 0,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "reconciledAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "mtiScoreBeforeSettlement" INTEGER NOT NULL,
    "mtiScoreAfterSettlement" INTEGER NOT NULL,
    "wasOnTime" BOOLEAN NOT NULL,
    "daysFromDueDate" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "walletId" UUID NOT NULL,
    "tradeCreditId" UUID,
    "settlementId" UUID,
    "entryType" "LedgerEntryType" NOT NULL,
    "category" "LedgerCategory" NOT NULL,
    "amountPaisa" BIGINT NOT NULL,
    "balanceAfterPaisa" BIGINT NOT NULL,
    "description" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(255) NOT NULL,
    "entryDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fees" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "tradeCreditId" UUID NOT NULL,
    "tierName" VARCHAR(50) NOT NULL,
    "amountPaisa" BIGINT NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'KES',
    "chargedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMP(3),

    CONSTRAINT "fees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mti_score_history" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "scoreBefore" INTEGER NOT NULL,
    "scoreAfter" INTEGER NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" VARCHAR(255) NOT NULL,
    "tradeCreditId" UUID,
    "adminId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mti_score_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "actorId" UUID,
    "targetUserId" UUID,
    "action" "AuditAction" NOT NULL,
    "resourceType" VARCHAR(50),
    "resourceId" VARCHAR(255),
    "metadata" JSONB,
    "ipAddress" VARCHAR(45),
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "global_config" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "key" VARCHAR(100) NOT NULL,
    "value" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "global_config_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daraja_webhook_logs" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "webhookType" VARCHAR(50) NOT NULL,
    "checkoutRequestId" VARCHAR(100),
    "mpesaReceiptNumber" VARCHAR(50),
    "rawPayload" JSONB NOT NULL,
    "processed" BOOLEAN NOT NULL DEFAULT false,
    "processedAt" TIMESTAMP(3),
    "processingError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daraja_webhook_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "till_verifications" (
    "id" UUID NOT NULL DEFAULT uuid_generate_v4(),
    "userId" UUID NOT NULL,
    "tillOrPochiNumber" VARCHAR(20) NOT NULL,
    "verificationType" VARCHAR(10) NOT NULL,
    "checkoutRequestId" VARCHAR(100),
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "till_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phoneNumber_key" ON "users"("phoneNumber");

-- CreateIndex
CREATE UNIQUE INDEX "users_mpesaTillNumber_key" ON "users"("mpesaTillNumber");

-- CreateIndex
CREATE UNIQUE INDEX "users_mpesaPochiNumber_key" ON "users"("mpesaPochiNumber");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_phoneNumber_idx" ON "users"("phoneNumber");

-- CreateIndex
CREATE INDEX "users_role_idx" ON "users"("role");

-- CreateIndex
CREATE INDEX "users_county_idx" ON "users"("county");

-- CreateIndex
CREATE INDEX "users_status_idx" ON "users"("status");

-- CreateIndex
CREATE INDEX "users_mtiScore_idx" ON "users"("mtiScore");

-- CreateIndex
CREATE INDEX "users_createdAt_idx" ON "users"("createdAt");

-- CreateIndex
CREATE INDEX "users_role_county_idx" ON "users"("role", "county");

-- CreateIndex
CREATE INDEX "users_role_status_mtiScore_idx" ON "users"("role", "status", "mtiScore");

-- CreateIndex
CREATE UNIQUE INDEX "retailer_profiles_userId_key" ON "retailer_profiles"("userId");

-- CreateIndex
CREATE INDEX "retailer_profiles_userId_idx" ON "retailer_profiles"("userId");

-- CreateIndex
CREATE INDEX "retailer_profiles_softLockActive_idx" ON "retailer_profiles"("softLockActive");

-- CreateIndex
CREATE UNIQUE INDEX "wholesaler_profiles_userId_key" ON "wholesaler_profiles"("userId");

-- CreateIndex
CREATE INDEX "wholesaler_profiles_userId_idx" ON "wholesaler_profiles"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_userId_key" ON "wallets"("userId");

-- CreateIndex
CREATE INDEX "wallets_userId_idx" ON "wallets"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "trade_credits_mpesaReceiptNumber_key" ON "trade_credits"("mpesaReceiptNumber");

-- CreateIndex
CREATE INDEX "trade_credits_retailerId_idx" ON "trade_credits"("retailerId");

-- CreateIndex
CREATE INDEX "trade_credits_wholesalerId_idx" ON "trade_credits"("wholesalerId");

-- CreateIndex
CREATE INDEX "trade_credits_status_idx" ON "trade_credits"("status");

-- CreateIndex
CREATE INDEX "trade_credits_dueDate_idx" ON "trade_credits"("dueDate");

-- CreateIndex
CREATE INDEX "trade_credits_createdAt_idx" ON "trade_credits"("createdAt");

-- CreateIndex
CREATE INDEX "trade_credits_retailerId_status_idx" ON "trade_credits"("retailerId", "status");

-- CreateIndex
CREATE INDEX "trade_credits_wholesalerId_status_idx" ON "trade_credits"("wholesalerId", "status");

-- CreateIndex
CREATE INDEX "trade_credits_status_dueDate_idx" ON "trade_credits"("status", "dueDate");

-- CreateIndex
CREATE INDEX "trade_credits_mpesaReceiptNumber_idx" ON "trade_credits"("mpesaReceiptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "settlements_mpesaReceiptNumber_key" ON "settlements"("mpesaReceiptNumber");

-- CreateIndex
CREATE INDEX "settlements_tradeCreditId_idx" ON "settlements"("tradeCreditId");

-- CreateIndex
CREATE INDEX "settlements_retailerId_idx" ON "settlements"("retailerId");

-- CreateIndex
CREATE INDEX "settlements_wholesalerId_idx" ON "settlements"("wholesalerId");

-- CreateIndex
CREATE INDEX "settlements_status_idx" ON "settlements"("status");

-- CreateIndex
CREATE INDEX "settlements_mpesaReceiptNumber_idx" ON "settlements"("mpesaReceiptNumber");

-- CreateIndex
CREATE INDEX "settlements_mpesaTransactionDate_idx" ON "settlements"("mpesaTransactionDate");

-- CreateIndex
CREATE INDEX "settlements_createdAt_idx" ON "settlements"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_entries_idempotencyKey_key" ON "ledger_entries"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ledger_entries_walletId_idx" ON "ledger_entries"("walletId");

-- CreateIndex
CREATE INDEX "ledger_entries_tradeCreditId_idx" ON "ledger_entries"("tradeCreditId");

-- CreateIndex
CREATE INDEX "ledger_entries_settlementId_idx" ON "ledger_entries"("settlementId");

-- CreateIndex
CREATE INDEX "ledger_entries_entryDate_idx" ON "ledger_entries"("entryDate");

-- CreateIndex
CREATE INDEX "ledger_entries_category_idx" ON "ledger_entries"("category");

-- CreateIndex
CREATE INDEX "ledger_entries_walletId_entryDate_idx" ON "ledger_entries"("walletId", "entryDate");

-- CreateIndex
CREATE INDEX "ledger_entries_idempotencyKey_idx" ON "ledger_entries"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "fees_tradeCreditId_key" ON "fees"("tradeCreditId");

-- CreateIndex
CREATE INDEX "fees_tradeCreditId_idx" ON "fees"("tradeCreditId");

-- CreateIndex
CREATE INDEX "fees_chargedAt_idx" ON "fees"("chargedAt");

-- CreateIndex
CREATE INDEX "mti_score_history_userId_idx" ON "mti_score_history"("userId");

-- CreateIndex
CREATE INDEX "mti_score_history_createdAt_idx" ON "mti_score_history"("createdAt");

-- CreateIndex
CREATE INDEX "mti_score_history_userId_createdAt_idx" ON "mti_score_history"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_userId_idx" ON "password_reset_tokens"("userId");

-- CreateIndex
CREATE INDEX "password_reset_tokens_tokenHash_idx" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expiresAt_idx" ON "password_reset_tokens"("expiresAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_idx" ON "audit_logs"("actorId");

-- CreateIndex
CREATE INDEX "audit_logs_targetUserId_idx" ON "audit_logs"("targetUserId");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_resourceType_resourceId_idx" ON "audit_logs"("resourceType", "resourceId");

-- CreateIndex
CREATE INDEX "audit_logs_action_createdAt_idx" ON "audit_logs"("action", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "global_config_key_key" ON "global_config"("key");

-- CreateIndex
CREATE INDEX "global_config_key_idx" ON "global_config"("key");

-- CreateIndex
CREATE INDEX "daraja_webhook_logs_checkoutRequestId_idx" ON "daraja_webhook_logs"("checkoutRequestId");

-- CreateIndex
CREATE INDEX "daraja_webhook_logs_mpesaReceiptNumber_idx" ON "daraja_webhook_logs"("mpesaReceiptNumber");

-- CreateIndex
CREATE INDEX "daraja_webhook_logs_processed_idx" ON "daraja_webhook_logs"("processed");

-- CreateIndex
CREATE INDEX "daraja_webhook_logs_webhookType_createdAt_idx" ON "daraja_webhook_logs"("webhookType", "createdAt");

-- CreateIndex
CREATE INDEX "till_verifications_userId_idx" ON "till_verifications"("userId");

-- CreateIndex
CREATE INDEX "till_verifications_checkoutRequestId_idx" ON "till_verifications"("checkoutRequestId");

-- AddForeignKey
ALTER TABLE "retailer_profiles" ADD CONSTRAINT "retailer_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wholesaler_profiles" ADD CONSTRAINT "wholesaler_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_credits" ADD CONSTRAINT "trade_credits_retailerId_fkey" FOREIGN KEY ("retailerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trade_credits" ADD CONSTRAINT "trade_credits_wholesalerId_fkey" FOREIGN KEY ("wholesalerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_retailerId_fkey" FOREIGN KEY ("retailerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_tradeCreditId_fkey" FOREIGN KEY ("tradeCreditId") REFERENCES "trade_credits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlements" ADD CONSTRAINT "settlements_wholesalerId_fkey" FOREIGN KEY ("wholesalerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "settlements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_tradeCreditId_fkey" FOREIGN KEY ("tradeCreditId") REFERENCES "trade_credits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mti_score_history" ADD CONSTRAINT "mti_score_history_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

