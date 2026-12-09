// @ts-check
// FILE LOCATION: backend/Services/subscriptionRevenueService.js
// DESCRIPTION: Books recurring platform revenue (vendor plan fees, Kente Club
//   membership fees) exactly once per payment. These rows have no orderId, so
//   the (orderId, source) unique key cannot dedupe them; instead every payment
//   carries a revenueRef (unique index, see migrateSubscriptionRevenue.js) and
//   is written with INSERT IGNORE. A redelivered webhook, or Paystack sending
//   both invoice.create and invoice.update for one paid invoice, books once.
import pool from '../config/db.js';
import { round2 } from '../../shared/pricing.js';

/**
 * Stable per-invoice key for a Paystack invoice.* payload, or null when the
 * payload carries nothing that identifies the specific billing period.
 * @param {any} data Paystack event `data`
 * @returns {string|null}
 */
export const invoiceKey = (data) => {
  if (data?.invoice_code) return String(data.invoice_code);
  if (data?.id != null) return `id:${data.id}`;
  const sub = data?.subscription?.subscription_code;
  const when = data?.period_start || data?.paid_at || data?.period_end;
  return sub && when ? `${sub}:${when}` : null;
};

/**
 * Amount actually charged on an invoice (Paystack sends subunits), falling
 * back to the price frozen at subscribe time.
 * @param {any} data @param {number|string|null|undefined} fallback
 */
export const invoiceAmount = (data, fallback) => {
  const sub = Number(data?.amount);
  if (Number.isFinite(sub) && sub > 0) return round2(sub / 100);
  return round2(Number(fallback) || 0);
};

/**
 * Book one recurring-revenue row. Idempotent on revenueRef.
 * @param {{ source: 'vendor_plan'|'membership', revenueRef: string|null, amount: number }} row
 * @param {{ execute: Function }} [executor]
 * @returns {Promise<boolean>} true if a row was written (false = duplicate or zero)
 */
export const bookSubscriptionRevenue = async ({ source, revenueRef, amount }, executor = pool) => {
  const amt = round2(Number(amount) || 0);
  if (!(amt > 0)) return false;
  if (!revenueRef) {
    // No stable key → cannot dedupe; book anyway (losing revenue is worse) but say so.
    console.warn(` ${source} revenue booked without a revenueRef — duplicate deliveries cannot be detected`);
  }
  const [res] = /** @type {any} */ (await executor.execute(
    `INSERT IGNORE INTO platform_revenue (orderId, amount, grossAmount, discountAmount, source, revenueRef, created_at)
     VALUES (NULL, ?, ?, 0, ?, ?, CURRENT_TIMESTAMP)`,
    [amt, amt, source, revenueRef ? String(revenueRef).slice(0, 160) : null]
  ));
  return res.affectedRows === 1;
};

/**
 * Is this charge.success a RECURRING subscription charge (vendor plan or Kente
 * Club renewal)? Paystack sends one on every billing date with its own
 * reference — not ours, so it matches no order. It carries the plan it billed;
 * a plan code we own means "subscription renewal, not an order". The renewal
 * itself (status, revenue) is handled by the invoice.update that follows.
 * First charges never reach this: they match our startReference earlier.
 * @param {any} data Paystack charge.success `data`
 * @param {{ execute: Function }} [executor]
 * @returns {Promise<boolean>}
 */
export const isSubscriptionRenewalCharge = async (data, executor = pool) => {
  const planCode = typeof data?.plan === 'string' ? data.plan : data?.plan?.plan_code;
  if (!planCode) return false;
  const [rows] = /** @type {any} */ (await executor.execute(
    `SELECT 1 FROM plans WHERE paystackPlanCode = ?
     UNION ALL
     SELECT 1 FROM membership_plans WHERE paystackPlanCode = ? LIMIT 1`,
    [planCode, planCode]
  ));
  return rows.length > 0;
};
