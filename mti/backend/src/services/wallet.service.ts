/**
 * MTI – Wallet Service
 *
 * Responsibilities:
 * – Fetch wallet balances (Redis cache → DB fallback)
 * – Credit / debit wallets atomically within Prisma transactions
 * – Write double-entry ledger entries for every movement
 * – Cache invalidation on every balance change
 * – Internal transfer between two wallets (e.g. platform fee absorption)
 * – Wallet statement (paginated ledger history)
 *
 * Design rules:
 * – All amounts in BigInt PAISA (KES × 100) — no floats, ever
 * – Every financial operation writes TWO ledger entries (debit + credit)
 * – Idempotency key on every ledger entry prevents webhook-retry duplicates
 * – Prisma transactions guarantee atomicity: balance update + ledger = one commit
 */

import { Prisma, LedgerEntryType, LedgerCategory } from '@prisma/client';
import { prisma } from '../database/prisma/client';
import {
  redisClient,
  cacheGet,
  cacheSet,
  cacheDel,
  CACHE_TTL,
} from '../config/redis';
import { logger } from '../config/logger';
import { AppError, ErrorCodes } from '../middleware/errorHandler';
import { generateIdempotencyKey, paisaToKes, kesToPaisa } from '../database/dbUtils';

// ─────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────

export interface WalletBalance {
  walletId: string;
  userId: string;
  balanceKes: number;      // Human-readable KES (converted from paisa)
  balancePaisa: bigint;    // Raw paisa (source of truth)
  lockedKes: number;
  lockedPaisa: bigint;
  availableKes: number;    // balance - locked
  availablePaisa: bigint;
  currency: string;
  lastUpdated: Date;
}

export interface LedgerEntryInput {
  walletId: string;
  entryType: LedgerEntryType;
  category: LedgerCategory;
  amountPaisa: bigint;
  description: string;
  tradeCreditId?: string;
  settlementId?: string;
  idempotencyKey: string;
}

export interface TransferInput {
  fromWalletId: string;
  toWalletId: string;
  amountPaisa: bigint;
  category: LedgerCategory;
  description: string;
  tradeCreditId?: string;
  settlementId?: string;
  idempotencyKey: string;
}

export interface LedgerPage {
  entries: LedgerEntryView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface LedgerEntryView {
  id: string;
  entryType: LedgerEntryType;
  category: LedgerCategory;
  amountKes: number;
  balanceAfterKes: number;
  description: string;
  entryDate: Date;
  tradeCreditId: string | null;
  settlementId: string | null;
}

// ─────────────────────────────────────────────
// CACHE HELPERS
// ─────────────────────────────────────────────

const walletCacheKey = (userId: string): string => `wallet:balance:${userId}`;
const walletIdCacheKey = (walletId: string): string => `wallet:id:${walletId}`;

/** Invalidate wallet balance cache for a user. Called after every balance change. */
export const invalidateWalletCache = async (
  userId: string,
  walletId: string,
): Promise<void> => {
  await Promise.all([
    cacheDel(walletCacheKey(userId)),
    cacheDel(walletIdCacheKey(walletId)),
  ]);
};

// ─────────────────────────────────────────────
// READ: GET WALLET BALANCE
// ─────────────────────────────────────────────

/**
 * Get a user's wallet balance.
 * Tries Redis cache first (60s TTL); falls back to DB on miss.
 */
export const getWalletBalance = async (userId: string): Promise<WalletBalance> => {
  // 1. Try cache
  const cached = await cacheGet<WalletBalance>(walletCacheKey(userId));
  if (cached) {
    // BigInt survives JSON serialisation as string — convert back
    cached.balancePaisa   = BigInt(cached.balancePaisa);
    cached.lockedPaisa    = BigInt(cached.lockedPaisa);
    cached.availablePaisa = BigInt(cached.availablePaisa);
    return cached;
  }

  // 2. DB fallback
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    select: {
      id: true,
      userId: true,
      balancePaisa: true,
      lockedPaisa: true,
      currency: true,
      updatedAt: true,
    },
  });

  if (!wallet) {
    throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  const availablePaisa = wallet.balancePaisa - wallet.lockedPaisa;

  const result: WalletBalance = {
    walletId:       wallet.id,
    userId:         wallet.userId,
    balanceKes:     paisaToKes(wallet.balancePaisa),
    balancePaisa:   wallet.balancePaisa,
    lockedKes:      paisaToKes(wallet.lockedPaisa),
    lockedPaisa:    wallet.lockedPaisa,
    availableKes:   paisaToKes(availablePaisa),
    availablePaisa,
    currency:       wallet.currency,
    lastUpdated:    wallet.updatedAt,
  };

  // Cache result (BigInt → string for JSON, converted back on read)
  await cacheSet(walletCacheKey(userId), result, CACHE_TTL.WALLET_BALANCE);

  return result;
};

/**
 * Get wallet by walletId (used in ledger operations where walletId is known).
 */
export const getWalletById = async (walletId: string): Promise<{
  id: string;
  userId: string;
  balancePaisa: bigint;
  lockedPaisa: bigint;
}> => {
  const wallet = await prisma.wallet.findUnique({
    where: { id: walletId },
    select: { id: true, userId: true, balancePaisa: true, lockedPaisa: true },
  });

  if (!wallet) {
    throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  return wallet;
};

// ─────────────────────────────────────────────
// WRITE: CREDIT A WALLET
// ─────────────────────────────────────────────

/**
 * Credit (increase) a wallet's balance within an existing Prisma transaction.
 * Writes one CREDIT ledger entry.
 *
 * MUST be called inside a prisma.$transaction() block.
 */
export const creditWallet = async (
  tx: Prisma.TransactionClient,
  input: LedgerEntryInput,
): Promise<bigint> => {
  if (input.amountPaisa <= BigInt(0)) {
    throw new AppError('Credit amount must be positive.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  // Atomic balance update + get new balance
  const updated = await tx.wallet.update({
    where: { id: input.walletId },
    data: { balancePaisa: { increment: input.amountPaisa } },
    select: { balancePaisa: true, userId: true },
  });

  // Write CREDIT ledger entry
  await tx.ledgerEntry.create({
    data: {
      walletId:         input.walletId,
      entryType:        LedgerEntryType.CREDIT,
      category:         input.category,
      amountPaisa:      input.amountPaisa,
      balanceAfterPaisa: updated.balancePaisa,
      description:      input.description,
      tradeCreditId:    input.tradeCreditId ?? null,
      settlementId:     input.settlementId  ?? null,
      idempotencyKey:   input.idempotencyKey,
    },
  });

  logger.info(
    {
      walletId: input.walletId,
      amountKes: paisaToKes(input.amountPaisa),
      category: input.category,
    },
    'Wallet credited',
  );

  return updated.balancePaisa;
};

// ─────────────────────────────────────────────
// WRITE: DEBIT A WALLET
// ─────────────────────────────────────────────

/**
 * Debit (decrease) a wallet's balance within an existing Prisma transaction.
 * Validates sufficient funds. Writes one DEBIT ledger entry.
 *
 * MUST be called inside a prisma.$transaction() block.
 */
export const debitWallet = async (
  tx: Prisma.TransactionClient,
  input: LedgerEntryInput,
): Promise<bigint> => {
  if (input.amountPaisa <= BigInt(0)) {
    throw new AppError('Debit amount must be positive.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  // Fetch current balance
  const wallet = await tx.wallet.findUnique({
    where: { id: input.walletId },
    select: { balancePaisa: true, lockedPaisa: true, userId: true },
  });

  if (!wallet) {
    throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  const availablePaisa = wallet.balancePaisa - wallet.lockedPaisa;
  if (availablePaisa < input.amountPaisa) {
    throw new AppError(
      `Insufficient wallet funds. Available: KES ${paisaToKes(availablePaisa).toFixed(2)}, Required: KES ${paisaToKes(input.amountPaisa).toFixed(2)}.`,
      422,
      ErrorCodes.WALLET_INSUFFICIENT_FUNDS,
    );
  }

  // Atomic balance update
  const updated = await tx.wallet.update({
    where: { id: input.walletId },
    data: { balancePaisa: { decrement: input.amountPaisa } },
    select: { balancePaisa: true, userId: true },
  });

  // Write DEBIT ledger entry
  await tx.ledgerEntry.create({
    data: {
      walletId:         input.walletId,
      entryType:        LedgerEntryType.DEBIT,
      category:         input.category,
      amountPaisa:      input.amountPaisa,
      balanceAfterPaisa: updated.balancePaisa,
      description:      input.description,
      tradeCreditId:    input.tradeCreditId ?? null,
      settlementId:     input.settlementId  ?? null,
      idempotencyKey:   input.idempotencyKey,
    },
  });

  logger.info(
    {
      walletId: input.walletId,
      amountKes: paisaToKes(input.amountPaisa),
      category: input.category,
    },
    'Wallet debited',
  );

  return updated.balancePaisa;
};

/** Compatibility wrapper: debit by walletId using legacy signature
 *  Previous callers used a simple signature without providing a transaction.
 *  This wrapper performs a transaction internally and invalidates cache.
 */
export const debitWalletSimple = async (
  walletId: string,
  userId: string | undefined,
  amountPaisa: bigint,
  category: LedgerCategory,
  description: string,
  idempotencyKey: string,
  tradeCreditId?: string,
): Promise<bigint> => {
  const wallet = await getWalletById(walletId);
  const result = await prisma.$transaction(async (tx) =>
    debitWallet(tx, {
      walletId,
      entryType: LedgerEntryType.DEBIT,
      category,
      amountPaisa,
      description,
      tradeCreditId,
      idempotencyKey,
    }),
  );

  await invalidateWalletCache(wallet.userId, walletId);
  return result;
};

/** Compatibility wrapper: credit by walletId using legacy signature */
export const creditWalletSimple = async (
  walletId: string,
  userId: string | undefined,
  amountPaisa: bigint,
  category: LedgerCategory,
  description: string,
  idempotencyKey: string,
  tradeCreditId?: string,
): Promise<bigint> => {
  const wallet = await getWalletById(walletId);
  const result = await prisma.$transaction(async (tx) =>
    creditWallet(tx, {
      walletId,
      entryType: LedgerEntryType.CREDIT,
      category,
      amountPaisa,
      description,
      tradeCreditId,
      idempotencyKey,
    }),
  );

  await invalidateWalletCache(wallet.userId, walletId);
  return result;
};

// ─────────────────────────────────────────────
// WRITE: INTERNAL TRANSFER (double-entry)
// ─────────────────────────────────────────────

/**
 * Transfer funds between two wallets atomically.
 * Creates exactly TWO ledger entries: one DEBIT + one CREDIT.
 * This is the core double-entry accounting operation.
 *
 * Used for:
 * – Platform fee absorption (retailer → platform revenue wallet)
 * – Wholesaler income distribution (settlement → wholesaler wallet)
 * – Platform share distribution (settlement → platform revenue wallet)
 */
export const internalTransfer = async (input: TransferInput): Promise<void> => {
  const { fromWalletId, toWalletId, amountPaisa, category, description,
    tradeCreditId, settlementId, idempotencyKey } = input;

  if (amountPaisa <= BigInt(0)) {
    throw new AppError('Transfer amount must be positive.', 400, ErrorCodes.VALIDATION_ERROR);
  }

  // Get both wallets' user IDs for cache invalidation
  const [fromWallet, toWallet] = await Promise.all([
    getWalletById(fromWalletId),
    getWalletById(toWalletId),
  ]);

  await prisma.$transaction(async (tx) => {
    // DEBIT from source
    await debitWallet(tx, {
      walletId:       fromWalletId,
      entryType:      LedgerEntryType.DEBIT,
      category,
      amountPaisa,
      description:    `Transfer out: ${description}`,
      tradeCreditId,
      settlementId,
      idempotencyKey: `${idempotencyKey}:debit`,
    });

    // CREDIT to destination
    await creditWallet(tx, {
      walletId:       toWalletId,
      entryType:      LedgerEntryType.CREDIT,
      category,
      amountPaisa,
      description:    `Transfer in: ${description}`,
      tradeCreditId,
      settlementId,
      idempotencyKey: `${idempotencyKey}:credit`,
    });
  });

  // Invalidate both wallets' cache after successful transfer
  await Promise.all([
    invalidateWalletCache(fromWallet.userId, fromWalletId),
    invalidateWalletCache(toWallet.userId,   toWalletId),
  ]);

  logger.info(
    { fromWalletId, toWalletId, amountKes: paisaToKes(amountPaisa), category },
    'Internal transfer completed',
  );
};

// ─────────────────────────────────────────────
// WRITE: LOCK / UNLOCK FUNDS
// ─────────────────────────────────────────────

/**
 * Lock funds (move to lockedPaisa) when a trade credit is issued.
 * Locked funds cannot be debited until unlocked.
 */
export const lockFunds = async (
  walletId: string,
  amountPaisa: bigint,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const wallet = await tx.wallet.findUnique({ where: { id: walletId }, select: { balancePaisa: true, lockedPaisa: true } });
    if (!wallet) throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);
    const available = wallet.balancePaisa - wallet.lockedPaisa;
    if (available < amountPaisa) {
      throw new AppError('Insufficient funds to lock.', 422, ErrorCodes.WALLET_INSUFFICIENT_FUNDS);
    }
    await tx.wallet.update({ where: { id: walletId }, data: { lockedPaisa: { increment: amountPaisa } } });
  });
};

/**
 * Unlock funds (reduce lockedPaisa) on settlement or cancellation.
 */
export const unlockFunds = async (
  walletId: string,
  amountPaisa: bigint,
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    await tx.wallet.update({ where: { id: walletId }, data: { lockedPaisa: { decrement: amountPaisa } } });
  });
};

// ─────────────────────────────────────────────
// READ: LEDGER HISTORY (paginated)
// ─────────────────────────────────────────────

/**
 * Get paginated ledger history for a wallet.
 * Used for wallet statements on Retailer and Wholesaler dashboards.
 */
export const getLedgerHistory = async (
  userId: string,
  optsOrPage: number | { page?: number; limit?: number; category?: LedgerCategory; from?: Date; to?: Date } = 1,
  limitOrUndefined?: number,
  categoryFilter?: LedgerCategory,
): Promise<LedgerPage> => {
  let page: number;
  let limit: number;
  let category: LedgerCategory | undefined;
  let from: Date | undefined;
  let to: Date | undefined;

  if (typeof optsOrPage === 'object') {
    page = optsOrPage.page ?? 1;
    limit = optsOrPage.limit ?? 20;
    category = optsOrPage.category;
    from = optsOrPage.from;
    to = optsOrPage.to;
  } else {
    page = optsOrPage;
    limit = limitOrUndefined ?? 20;
    category = categoryFilter;
  }
  // Get wallet ID for this user
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!wallet) {
    throw new AppError('Wallet not found.', 404, ErrorCodes.NOT_FOUND);
  }

  const where: Prisma.LedgerEntryWhereInput = {
    walletId: wallet.id,
    ...(category ? { category } : {}),
    ...(from || to ? { entryDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  const [total, entries] = await Promise.all([
    prisma.ledgerEntry.count({ where }),
    prisma.ledgerEntry.findMany({
      where,
      orderBy: { entryDate: 'desc' },
      skip:  (page - 1) * limit,
      take:  limit,
      select: {
        id:                true,
        entryType:         true,
        category:          true,
        amountPaisa:       true,
        balanceAfterPaisa: true,
        description:       true,
        entryDate:         true,
        tradeCreditId:     true,
        settlementId:      true,
      },
    }),
  ]);

  return {
    entries: entries.map((e) => ({
      id:               e.id,
      entryType:        e.entryType,
      category:         e.category,
      amountKes:        paisaToKes(e.amountPaisa),
      balanceAfterKes:  paisaToKes(e.balanceAfterPaisa),
      description:      e.description,
      entryDate:        e.entryDate,
      tradeCreditId:    e.tradeCreditId,
      settlementId:     e.settlementId,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
};

// ─────────────────────────────────────────────
// HELPER: FEE ABSORPTION
// ─────────────────────────────────────────────

/**
 * Absorb Daraja (M-PESA) transaction fees from the Platform Revenue Wallet.
 * Users always receive/pay net amounts — the platform covers Daraja fees.
 *
 * Called during settlement processing (Phase 6).
 */
export const absorbDarajaFee = async (
  platformWalletId: string,
  darajaFeePaisa:   bigint,
  mpesaReceiptNumber: string,
): Promise<void> => {
  if (darajaFeePaisa <= BigInt(0)) return;

  const idempotencyKey = generateIdempotencyKey({
    category:           'DARAJA_FEE_ABSORPTION',
    walletId:           platformWalletId,
    mpesaReceiptNumber,
  });

  const wallet = await getWalletById(platformWalletId);

  await prisma.$transaction(async (tx) => {
    await debitWallet(tx, {
      walletId:       platformWalletId,
      entryType:      LedgerEntryType.DEBIT,
      category:       LedgerCategory.DARAJA_FEE_ABSORPTION,
      amountPaisa:    darajaFeePaisa,
      description:    `Daraja transaction fee absorbed for M-PESA receipt ${mpesaReceiptNumber}`,
      idempotencyKey,
    });
  });

  await invalidateWalletCache(wallet.userId, platformWalletId);

  logger.info(
    { platformWalletId, feeKes: paisaToKes(darajaFeePaisa), mpesaReceiptNumber },
    'Daraja fee absorbed by platform',
  );
};

// ─────────────────────────────────────────────
// HELPER: SETTLEMENT DISTRIBUTION (70 / 30)
// ─────────────────────────────────────────────

export interface SettlementDistributionInput {
  tradeCreditId:        string;
  settlementId:         string;
  mpesaReceiptNumber:   string;

  // Wallets
  wholesalerWalletId:   string;
  platformWalletId:     string;

  // Amounts (all in paisa)
  wholesalerSharePaisa: bigint;   // Principal + 70% interest
  platformSharePaisa:   bigint;   // Facilitation fee + 30% interest

  // User IDs for cache invalidation
  wholesalerUserId:     string;
}

/**
 * Distribute a settled payment to wholesaler (70% interest + principal)
 * and platform (facilitation fee + 30% interest).
 *
 * This is the financial heart of every MTI settlement.
 * Creates 2 ledger entries (one per wallet).
 */
export const distributeSettlement = async (
  input: SettlementDistributionInput,
): Promise<void> => {
  const {
    tradeCreditId, settlementId, mpesaReceiptNumber,
    wholesalerWalletId, platformWalletId,
    wholesalerSharePaisa, platformSharePaisa,
    wholesalerUserId,
  } = input;

  const platformWallet   = await getWalletById(platformWalletId);
  const platformUserId   = platformWallet.userId;

  await prisma.$transaction(async (tx) => {
    // Credit wholesaler: principal + 70% of interest
    await creditWallet(tx, {
      walletId:       wholesalerWalletId,
      entryType:      LedgerEntryType.CREDIT,
      category:       LedgerCategory.WHOLESALER_INCOME,
      amountPaisa:    wholesalerSharePaisa,
      description:    `Settlement income – Stock Advance principal + 70% interest (M-PESA: ${mpesaReceiptNumber})`,
      tradeCreditId,
      settlementId,
      idempotencyKey: generateIdempotencyKey({
        category:           'WHOLESALER_INCOME',
        tradeCreditId,
        settlementId,
        walletId:           wholesalerWalletId,
        mpesaReceiptNumber,
      }),
    });

    // Credit platform: facilitation fee + 30% of interest
    await creditWallet(tx, {
      walletId:       platformWalletId,
      entryType:      LedgerEntryType.CREDIT,
      category:       LedgerCategory.PLATFORM_FEE_INCOME,
      amountPaisa:    platformSharePaisa,
      description:    `Platform income – Facilitation fee + 30% interest (M-PESA: ${mpesaReceiptNumber})`,
      tradeCreditId,
      settlementId,
      idempotencyKey: generateIdempotencyKey({
        category:           'PLATFORM_FEE_INCOME',
        tradeCreditId,
        settlementId,
        walletId:           platformWalletId,
        mpesaReceiptNumber,
      }),
    });
  });

  // Invalidate both wallet caches
  await Promise.all([
    invalidateWalletCache(wholesalerUserId, wholesalerWalletId),
    invalidateWalletCache(platformUserId,   platformWalletId),
  ]);

  logger.info(
    {
      tradeCreditId,
      settlementId,
      wholesalerKes: paisaToKes(wholesalerSharePaisa),
      platformKes:   paisaToKes(platformSharePaisa),
    },
    'Settlement distribution complete (70/30 split)',
  );
};
