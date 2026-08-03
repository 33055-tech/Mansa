import path from 'node:path';
import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

dotenv.config({ path: path.resolve(__dirname, '.env') });

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export default defineConfig({
  schema: path.join('src', 'database', 'prisma', 'schema.prisma'),
  migrations: {
    path: path.join('src', 'database', 'prisma', 'migrations'),
  },
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgresql://mti_user:Postgres1234@localhost:5432/mti_db?schema=public',
  },
});
