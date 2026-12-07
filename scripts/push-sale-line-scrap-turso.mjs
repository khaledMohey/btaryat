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
const cols = await db.execute('PRAGMA table_info(SalesInvoiceLine)');
const names = new Set(cols.rows.map((r) => String(r.name)));
const add = [
  ['hasScrap', 'INTEGER NOT NULL DEFAULT 0'],
  ['scrapKg', 'REAL NOT NULL DEFAULT 0'],
  ['scrapPieces', 'REAL NOT NULL DEFAULT 0'],
  ['scrapPriceKg', 'REAL NOT NULL DEFAULT 0'],
  ['scrapAmount', 'REAL NOT NULL DEFAULT 0'],
  ['scrapKind', "TEXT NOT NULL DEFAULT 'SCRAP'"],
];
for (const [name, ddl] of add) {
  if (names.has(name)) {
    console.log(`SalesInvoiceLine.${name} exists`);
    continue;
  }
  await db.execute(`ALTER TABLE SalesInvoiceLine ADD COLUMN ${name} ${ddl}`);
  console.log(`added SalesInvoiceLine.${name}`);
}
