// @ts-check
// FILE LOCATION: backend/migratePromotionTypes.js
// DESCRIPTION: promotions.type must accept every type the admin form offers
//   (banner, popup, event, discount, giveaway, promo). branding_house.sql has
//   all six, but databases created before those were added only have
//   banner/popup/event, so creating a Discount/Giveaway/Promo promotion failed
//   with a truncation error. Additive; idempotent.
// Run from backend/:  node migratePromotionTypes.js
import pool from './config/db.js';

const WANTED = ['banner', 'popup', 'event', 'discount', 'giveaway', 'promo'];

try {
  const [rows] = /** @type {any} */ (await pool.query(
    `SELECT COLUMN_TYPE AS t, COLUMN_DEFAULT AS d, IS_NULLABLE AS n FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promotions' AND COLUMN_NAME = 'type'`
  ));
  if (rows.length) {
    const current = [...String(rows[0].t).matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const missing = WANTED.filter((v) => !current.includes(v));
    if (missing.length) {
      const all = [...current, ...missing].map((v) => pool.escape(v)).join(',');
      const def = rows[0].d == null ? '' : ` DEFAULT ${pool.escape(rows[0].d)}`;
      await pool.query(`ALTER TABLE promotions MODIFY COLUMN type ENUM(${all}) ${rows[0].n === 'YES' ? 'NULL' : 'NOT NULL'}${def}`);
      console.log(` Added ${missing.join(', ')} to promotions.type`);
    }
  }
  console.log('✅ promotion types ready');
  await pool.end();
  process.exit(0);
} catch (err) {
  console.error(`❌ migratePromotionTypes failed: ${/** @type {any} */ (err).message}`);
  await pool.end().catch(() => {});
  process.exit(1);
}
