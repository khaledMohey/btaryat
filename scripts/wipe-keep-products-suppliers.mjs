/**
 * Wipes all Turso business data except products + suppliers (and their setup links).
 * Keeps: Product, Category, ProductCustomField, ProductFieldValue, ProductWarehouse,
 *        Supplier, SupplierWarehouse, Warehouse, User, Setting, CashAccount, PayMethod
 * Resets supplier.balance → openingBalance, cash balances → 0, stock → empty.
 * Ensures walk-in customer exists.
 *
 * Usage: node scripts/wipe-keep-products-suppliers.mjs
 */
import { existsSync, readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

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

function cuid() {
  return `c${Date.now().toString(36)}${randomBytes(8).toString('hex')}`;
}

const KEEP = new Set([
  'Product',
  'Category',
  'ProductCustomField',
  'ProductFieldValue',
  'ProductWarehouse',
  'Supplier',
  'SupplierWarehouse',
  'Warehouse',
  'User',
  'Setting',
  'CashAccount',
  'PayMethod',
]);

async function main() {
  const tables = await db.execute(
    `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%'`,
  );
  const names = tables.rows.map((r) => String(r.name));

  const preferred = [
    'IdempotencyKey', 'AutomationRun', 'AutomationRule', 'Attachment', 'FileBlob', 'RecordNote', 'TaskComment', 'WorkTask',
    'SavedReport', 'SavedView', 'AppNotification', 'AuditLog', 'TradeDocumentLine', 'TradeDocument',
    'BankCheck', 'Expense', 'ExpenseCategory', 'CashierShift', 'CashTransaction', 'Receipt', 'Payment',
    'OldBattery', 'ScrapSale', 'SalesReturnLine', 'SalesReturn', 'PurchaseReturnLine', 'PurchaseReturn',
    'SalesInvoiceLine', 'SalesInvoice', 'PurchaseInvoiceLine', 'PurchaseInvoice',
    'StockTransferLine', 'StockTransfer', 'StockMovement', 'StockBalance', 'ProductLocation', 'WarehouseLocation',
    'CustomerWarehouse', 'UserWarehouse', 'CustomerPrice', 'FiscalPeriodLog', 'FiscalPeriod', 'Sequence',
    'Customer', 'OrgNode',
  ];

  const toWipe = [
    ...preferred.filter((n) => names.includes(n) && !KEEP.has(n)),
    ...names.filter((n) => !KEEP.has(n) && !preferred.includes(n)),
  ];

  console.log(`keeping: ${[...KEEP].filter((n) => names.includes(n)).join(', ')}`);
  console.log(`wiping ${toWipe.length} tables...`);

  try {
    await db.execute('PRAGMA foreign_keys = OFF');
  } catch {
    /* remote may ignore */
  }

  for (const name of toWipe) {
    await db.execute({ sql: `DELETE FROM "${name}"`, args: [] });
    console.log(`cleared ${name}`);
  }

  // Reset supplier current balance to opening only (no invoices/payments left).
  await db.execute(`UPDATE "Supplier" SET balance = COALESCE(openingBalance, 0)`);
  console.log('reset Supplier.balance = openingBalance');

  // Zero cash / bank vaults (opening balances cleared with the rest of the data).
  await db.execute(`UPDATE "CashAccount" SET balance = 0`);
  console.log('reset CashAccount.balance = 0');

  try {
    await db.execute('PRAGMA foreign_keys = ON');
  } catch {
    /* remote may ignore */
  }

  const now = new Date().toISOString();
  const walkIn = await db.execute(`SELECT id FROM "Customer" WHERE code = 'WALKIN' LIMIT 1`);
  if (!walkIn.rows.length) {
    await db.execute({
      sql: `INSERT INTO "Customer" (id, code, name, notes, balance, creditLimit, priceList, isActive, createdAt, updatedAt)
            VALUES (?, 'WALKIN', 'عميل سريع', 'عميل نقدي يشتري مرة ويمشي', 0, 0, 'RETAIL', 1, ?, ?)`,
      args: [cuid(), now, now],
    });
    console.log('seeded WALKIN customer');
  }

  const counts = await db.batch([
    { sql: 'SELECT COUNT(*) AS n FROM "Product"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "Supplier"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "Warehouse"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "User"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "SalesInvoice"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "PurchaseInvoice"', args: [] },
    { sql: 'SELECT COUNT(*) AS n FROM "StockBalance"', args: [] },
  ], 'read');

  console.log('done');
  console.log({
    products: Number(counts[0].rows[0].n),
    suppliers: Number(counts[1].rows[0].n),
    warehouses: Number(counts[2].rows[0].n),
    users: Number(counts[3].rows[0].n),
    salesInvoices: Number(counts[4].rows[0].n),
    purchaseInvoices: Number(counts[5].rows[0].n),
    stockBalances: Number(counts[6].rows[0].n),
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
