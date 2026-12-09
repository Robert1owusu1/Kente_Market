// @ts-check
// FILE LOCATION: backend/migrateSubscriptionRevenue.js
// DESCRIPTION: Idempotent booking of recurring (orderId-less) platform revenue.
//   - platform_revenue.revenueRef: a per-payment key (e.g. the Paystack invoice
//     code) with a UNIQUE index, so a redelivered or duplicated webhook can
//     never book the same subscription payment twice. NULL for order-linked
//     rows (those are already keyed by (orderId, source)).
//   - 'vendor_plan' added to platform_revenue.source: vendor plan fees were
//     never booked as platform revenue, so Platform Earnings omitted them.
//   Additive; idempotent.
// Run from backend/:  node migrateSubscriptionRevenue.js
import pool from './config/db.js';

const columnExists = async (/** @type {string} */ table, /** @type {string} */ column) => {
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  return /** @type {any[]} */ (rows).length > 0;
};
const indexExists = async (/** @type {string} */ table, /** @type {string} */ index) => {
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [table, index]
  );
  return /** @type {any[]} */ (rows).length > 0;
};

/** Append values to an ENUM column, preserving its existing members. */
const ensureEnumValues = async (/** @type {string} */ table, /** @type {string} */ column, /** @type {string[]} */ wanted) => {
  const [rows] = /** @type {any} */ (await pool.query(
    `SELECT COLUMN_TYPE, COLUMN_DEFAULT, IS_NULLABLE FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  ));
  if (!rows.length) throw new Error(`${table}.${column} not found`);
  const { COLUMN_TYPE: type, COLUMN_DEFAULT: def, IS_NULLABLE: nullable } = rows[0];
  const current = [...String(type).matchAll(/'((?:[^']|'')*)'/g)].map((m) => m[1].replace(/''/g, "'"));
  const missing = wanted.filter((v) => !current.includes(v));
  if (!missing.length) return;
  const all = [...current, ...missing].map((v) => pool.escape(v)).join(',');
  const defSql = def == null ? '' : ` DEFAULT ${pool.escape(def)}`;
  await pool.query(`ALTER TABLE ${table} MODIFY COLUMN ${column} ENUM(${all}) ${nullable === 'YES' ? 'NULL' : 'NOT NULL'}${defSql}`);
  console.log(` Added ${missing.join(', ')} to ${table}.${column}`);
};

try {
  await ensureEnumValues('platform_revenue', 'source', ['vendor_plan']);
  if (!(await columnExists('platform_revenue', 'revenueRef'))) {
    await pool.query(
      `ALTER TABLE platform_revenue ADD COLUMN revenueRef VARCHAR(160) NULL
       COMMENT 'per-payment idempotency key for orderId-less revenue (subscription invoices)'`
    );
    console.log(' Added platform_revenue.revenueRef');
  }
  if (!(await indexExists('platform_revenue', 'uq_platform_revenue_ref'))) {
    await pool.query(`ALTER TABLE platform_revenue ADD UNIQUE KEY uq_platform_revenue_ref (revenueRef)`);
    console.log(' Added unique index platform_revenue.uq_platform_revenue_ref');
  }
  console.log('✅ subscription revenue schema ready');
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error(`❌ migrateSubscriptionRevenue failed: ${/** @type {any} */ (err).message}`);
  await pool.end().catch(() => {});
  process.exit(1);
}
