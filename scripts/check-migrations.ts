// Dry-run pending migrations against a COPY of a database file. Usage: tsx scripts/check-migrations.ts <copy.db>
import Database from 'better-sqlite3';
import { openDb } from '../server/db/client';

const file = process.argv[2];
if (!file) throw new Error('Pass the path of a database copy');
openDb(file);
const d = new Database(file, { readonly: true });
console.log('players:', d.prepare('select name, recovery_code from players').all());
for (const t of ['sessions', 'session_players', 'courts', 'matches'])
  console.log(`${t}:`, (d.prepare(`select count(*) c from ${t}`).get() as { c: number }).c);
console.log('foreign key problems:', d.pragma('foreign_key_check'));
