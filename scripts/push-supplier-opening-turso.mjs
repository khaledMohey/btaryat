import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const envFile of [join(root, '.env.local'), join(root, 'apps', 'api', '.env')]) {
  if (!existsSync(envFile)) continue;
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]]) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const cols = await db.execute('PRAGMA table_info(Supplier)');
const has = cols.rows.some((r) => String(r.name) === 'openingBalance');
if (has) {
  console.log('Supplier.openingBalance exists');
} else {
  await db.execute('ALTER TABLE Supplier ADD COLUMN openingBalance REAL NOT NULL DEFAULT 0');
  console.log('added Supplier.openingBalance');
}
