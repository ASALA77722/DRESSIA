import { defineConfig } from 'drizzle-kit';

/**
 * Configuration Drizzle. `drizzle-kit generate` crée les migrations SQL à partir de src/db/schema.ts
 * sans nécessiter de serveur PostgreSQL ; `drizzle-kit migrate` les applique à la base indiquée par DATABASE_URL.
 */
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/postgres',
  },
  strict: true,
  verbose: true,
});
