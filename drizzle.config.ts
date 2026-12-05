import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: './server/db/schema.ts',
  out: './drizzle',
  // Same file the server uses (see DB_FILE in server/index.ts); used by `npm run db:studio`.
  dbCredentials: { url: process.env.DB_FILE ?? 'data/openqueue.db' },
});
