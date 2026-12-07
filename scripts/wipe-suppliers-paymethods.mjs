/**
 * Deletes all suppliers (and supplier-linked docs) + all payment methods + cash accounts from Turso.
 * Usage: node scripts/wipe-suppliers-paymethods.mjs
 */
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

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url || !authToken) throw new Error('Missing TURSO_DATABASE_URL / TURSO_AUTH_TOKEN');

const db = createClient({ url, authToken });

async function count(sql) {
  const r = await db.execute(sql);
  return Number(r.rows[0]?.n ?? 0);
}

async function main() {
  console.log('before', {
    suppliers: await count('SELECT COUNT(*) AS n FROM Supplier'),
    payMethods: await count('SELECT COUNT(*) AS n FROM PayMethod'),
    cashAccounts: await count('SELECT COUNT(*) AS n FROM CashAccount'),
  });

  try {
    await db.execute('PRAGMA foreign_keys = OFF');
  } catch {
    /* remote may ignore */
  }

  const steps = [
    'DELETE FROM PurchaseInvoiceLine WHERE invoiceId IN (SELECT id FROM PurchaseInvoice)',
    'DELETE FROM PurchaseInvoice',
    'DELETE FROM PurchaseReturnLine WHERE returnId IN (SELECT id FROM PurchaseReturn)',
    'DELETE FROM PurchaseReturn',
    'DELETE FROM Payment',
    'DELETE FROM ScrapSale',
    'UPDATE OldBattery SET supplierId = NULL',
    'UPDATE BankCheck SET supplierId = NULL',
    'UPDATE TradeDocument SET supplierId = NULL',
    'DELETE FROM SupplierWarehouse',
    'DELETE FROM Supplier',
    'DELETE FROM CashierShift',
    'DELETE FROM CashTransaction',
    'DELETE FROM Expense',
    'UPDATE Receipt SET cashAccountId = NULL',
    'UPDATE SalesReturn SET cashAccountId = NULL',
    'UPDATE BankCheck SET accountId = NULL',
    'DELETE FROM PayMethod',
    'DELETE FROM CashAccount',
  ];

  for (const sql of steps) {
    const r = await db.execute(sql);
    console.log(`${sql.slice(0, 70)} → ${r.rowsAffected ?? 0}`);
  }

  try {
    await db.execute('PRAGMA foreign_keys = ON');
  } catch {
    /* remote may ignore */
  }

  console.log('after', {
    suppliers: await count('SELECT COUNT(*) AS n FROM Supplier'),
    payMethods: await count('SELECT COUNT(*) AS n FROM PayMethod'),
    cashAccounts: await count('SELECT COUNT(*) AS n FROM CashAccount'),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
