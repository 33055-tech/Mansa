/**
 * MTI – Database Seed Script
 *
 * Creates:
 * 1. Super-Admin user + wallet
 * 2. Platform Revenue Wallet (special system wallet)
 * 3. Global config defaults (already in migration SQL, but idempotent here)
 * 4. Sample retailer + wholesaler (development only)
 *
 * Run: npm --workspace=backend run db:seed
 */

import { PrismaClient, UserRole, UserStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcryptjs';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';
import path from 'path';
import { env } from '../../config/env';

for (const envPath of [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../../.env'),
  path.resolve(process.cwd(), '.env'),
]) {
  dotenv.config({ path: envPath });
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL ?? 'postgresql://mti_user:Postgres1234@localhost:5432/mti_db?schema=public' }),
});

// ── Helpers ───────────────────────────────────────────────────

const hashPassword = async (plain: string): Promise<string> =>
  bcrypt.hash(plain, 12);

const log = (msg: string): void => {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] ${msg}`);
};

// ── Main Seed ─────────────────────────────────────────────────

const seed = async (): Promise<void> => {
  log('🌱 Starting MTI database seed...');

  // ── 1. Platform Revenue Wallet User ──────────────────────────
  // This is a special system user whose wallet accumulates platform revenue.
  // UUID is fixed and referenced in env: PLATFORM_REVENUE_WALLET_UUID
  const platformWalletUserId = env.PLATFORM_REVENUE_WALLET_UUID ?? uuidv4();

  const platformUser = await prisma.user.upsert({
    where: { email: 'platform-revenue@system.mti.internal' },
    update: {},
    create: {
      id: platformWalletUserId,
      email: 'platform-revenue@system.mti.internal',
      phoneNumber: '+254000000000',
      passwordHash: await hashPassword(uuidv4()), // Random – no one logs in as this user
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      fullName: 'MTI Platform Revenue',
      businessName: 'MTI Platform',
      county: 'Nairobi',
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.wallet.upsert({
    where: { userId: platformUser.id },
    update: {},
    create: {
      userId: platformUser.id,
      balancePaisa: BigInt(0),
      currency: 'KES',
    },
  });
  log(`✅ Platform Revenue Wallet – userId: ${platformUser.id}`);

  // ── 2. Super-Admin User ────────────────────────────────────────
  const adminEmail = env.ADMIN_INITIAL_EMAIL ?? 'admin@mti.co.ke';
  const adminPassword = env.ADMIN_INITIAL_PASSWORD ?? 'ChangeMe@12345!';

  const adminUser = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      email: adminEmail,
      phoneNumber: '+254000000001',
      passwordHash: await hashPassword(adminPassword),
      role: UserRole.SUPER_ADMIN,
      status: UserStatus.ACTIVE,
      fullName: 'MTI Super Administrator',
      businessName: 'MTI Administration',
      county: 'Nairobi',
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.wallet.upsert({
    where: { userId: adminUser.id },
    update: {},
    create: {
      userId: adminUser.id,
      balancePaisa: BigInt(0),
      currency: 'KES',
    },
  });
  log(`✅ Super-Admin created – email: ${adminEmail}`);

  // ── 3. Development sample data (skip in production) ───────────
  if (process.env.NODE_ENV === 'production') {
    log('ℹ️  Skipping sample data in production environment.');
    return;
  }

  // Sample Wholesaler
  const wholesaler = await prisma.user.upsert({
    where: { email: 'wholesaler@demo.mti.co.ke' },
    update: {},
    create: {
      email: 'wholesaler@demo.mti.co.ke',
      phoneNumber: '+254711000001',
      passwordHash: await hashPassword('Demo@Wholesaler1'),
      role: UserRole.WHOLESALER,
      status: UserStatus.ACTIVE,
      fullName: 'James Kamau',
      businessName: 'Kamau General Supplies',
      county: 'Nairobi',
      subCounty: 'Westlands',
      latitude: -1.2641,
      longitude: 36.8029,
      mtiScore: 75,
      emailVerified: true,
      emailVerifiedAt: new Date(),
      tillVerified: true,
      mpesaTillNumber: '5001234',
    },
  });

  await prisma.wallet.upsert({
    where: { userId: wholesaler.id },
    update: {},
    create: {
      userId: wholesaler.id,
      balancePaisa: BigInt(50_000_00), // KES 50,000
      currency: 'KES',
    },
  });

  await prisma.wholesalerProfile.upsert({
    where: { userId: wholesaler.id },
    update: {},
    create: {
      userId: wholesaler.id,
      preferredInterestRateMin: 2.0,
      preferredInterestRateMax: 8.0,
      businessCategory: 'General Merchandise',
    },
  });
  log(`✅ Demo Wholesaler – email: wholesaler@demo.mti.co.ke`);

  // Sample Retailer 1
  const retailer1 = await prisma.user.upsert({
    where: { email: 'retailer1@demo.mti.co.ke' },
    update: {},
    create: {
      email: 'retailer1@demo.mti.co.ke',
      phoneNumber: '+254722000001',
      passwordHash: await hashPassword('Demo@Retailer1'),
      role: UserRole.RETAILER,
      status: UserStatus.ACTIVE,
      fullName: 'Mary Wanjiru',
      businessName: 'Wanjiru Kiosk',
      county: 'Nairobi',
      subCounty: 'Kasarani',
      latitude: -1.2197,
      longitude: 36.8973,
      mtiScore: 60,
      emailVerified: true,
      emailVerifiedAt: new Date(),
      tillVerified: true,
      mpesaPochiNumber: '+254722000001',
    },
  });

  await prisma.wallet.upsert({
    where: { userId: retailer1.id },
    update: {},
    create: {
      userId: retailer1.id,
      balancePaisa: BigInt(5_000_00), // KES 5,000
      currency: 'KES',
    },
  });

  await prisma.retailerProfile.upsert({
    where: { userId: retailer1.id },
    update: {},
    create: {
      userId: retailer1.id,
      businessType: 'General Store',
      yearsInOperation: 3,
      averageMonthlySales: 45_000,
      activeTradeCredits: 0,
    },
  });
  log(`✅ Demo Retailer 1 – email: retailer1@demo.mti.co.ke`);

  // Sample Retailer 2 (with lower MTI score)
  const retailer2 = await prisma.user.upsert({
    where: { email: 'retailer2@demo.mti.co.ke' },
    update: {},
    create: {
      email: 'retailer2@demo.mti.co.ke',
      phoneNumber: '+254733000002',
      passwordHash: await hashPassword('Demo@Retailer2'),
      role: UserRole.RETAILER,
      status: UserStatus.ACTIVE,
      fullName: 'Peter Odhiambo',
      businessName: 'Odhiambo Duka',
      county: 'Kisumu',
      subCounty: 'Kisumu Central',
      latitude: -0.0917,
      longitude: 34.7680,
      mtiScore: 35, // Low score – max 1 active credit
      emailVerified: true,
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.wallet.upsert({
    where: { userId: retailer2.id },
    update: {},
    create: {
      userId: retailer2.id,
      balancePaisa: BigInt(0),
      currency: 'KES',
    },
  });

  await prisma.retailerProfile.upsert({
    where: { userId: retailer2.id },
    update: {},
    create: {
      userId: retailer2.id,
      businessType: 'Grocery Store',
      yearsInOperation: 1,
      activeTradeCredits: 0,
    },
  });
  log(`✅ Demo Retailer 2 – email: retailer2@demo.mti.co.ke`);

  log('');
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log('🎉 MTI Database seed complete!');
  log('');
  log('Demo credentials (development only):');
  log(`  Super-Admin  : ${adminEmail} / ${adminPassword}`);
  log('  Wholesaler   : wholesaler@demo.mti.co.ke / Demo@Wholesaler1');
  log('  Retailer 1   : retailer1@demo.mti.co.ke  / Demo@Retailer1');
  log('  Retailer 2   : retailer2@demo.mti.co.ke  / Demo@Retailer2');
  log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
};

seed()
  .catch((err) => {
    console.error('❌ Seed failed:', err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
