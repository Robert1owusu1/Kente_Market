// FILE LOCATION: backend/tests/subscriptionRenewalWebhook.test.js
// DESCRIPTION: Recurring-billing webhooks driven over real HTTP through
//   POST /api/payments/paystack-webhook, with Paystack's HMAC signature.
//
// Regressions covered:
//   1. The route's dedupe key for invoice.* events was the SUBSCRIPTION code,
//      which is identical every billing period. Month 2's invoice.update was
//      answered "Duplicate ignored": renewals never recorded, and a past_due
//      vendor who then paid stayed locked. Keyed per invoice now.
//   2. Kente Club revenue was a plain INSERT with no dedupe: a redelivery, or
//      invoice.create + invoice.update for one paid invoice, booked twice.
//   3. Vendor plan fees were never booked as platform revenue at all.
//
// The existing lifecycle suites call the services directly, so none of them
// could see (1). axios is stubbed; nothing reaches Paystack.
import { test, describe, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.EMAIL_DISABLED = '1';
process.env.REDIS_URL = '';
process.env.JWT_SECRET ||= 'sub-renewal-secret-for-tests-only-not-a-key';
// Before paymentRoutes is imported: it captures the secret at module scope.
process.env.PAYSTACK_SECRET_KEY ||= 'sk_test_sub_renewal_secret_for_tests_only';

let pool = null;
let dbAvailable = true;
try {
  pool = (await import('../config/db.js')).default;
  await pool.query('SELECT 1');
} catch {
  dbAvailable = false;
  pool = null;
}

const TS = Date.now();
const SIGN = (raw) => crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(raw).digest('hex');

const V = {
  planCode: `PLN_vren_${TS}`, cust: `CUS_vren_${TS}`, sub: `SUB_vren_${TS}`, ref: `VSUB_vren_${TS}`,
  price: 70, userId: null, vendorId: null, planId: null, subId: null,
};
const M = {
  planCode: `PLN_mren_${TS}`, cust: `CUS_mren_${TS}`, sub: `SUB_mren_${TS}`, ref: `MEMB_mren_${TS}`,
  price: 80, userId: null, planId: null, membershipId: null,
};
const INV = (tag) => `INV_${tag}_${TS}`;

let server = null;

const post = async (body) => {
  const raw = JSON.stringify(body);
  const res = await fetch(`${server.baseUrl}/api/payments/paystack-webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-paystack-signature': SIGN(raw) },
    body: raw,
  });
  return { status: res.status, text: await res.text() };
};

/** Paystack-shaped invoice event. amount in pesewas. */
const invoiceEvent = (event, { invoiceCode, subCode, status, amountGhs, paidAt }) => ({
  event,
  data: {
    invoice_code: invoiceCode,
    amount: Math.round(amountGhs * 100),
    status,
    paid: status === 'success',
    paid_at: status === 'success' ? paidAt : null,
    subscription: { subscription_code: subCode, status: 'active', next_payment_date: '2027-03-01T00:00:00.000Z' },
  },
});

// This run's revenue rows only (start ref + invoice codes suffixed with TS).
const vendorRevenue = async () => {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM platform_revenue
     WHERE revenueRef = ? OR (revenueRef LIKE 'vendor_plan:invoice:INV_v%' AND revenueRef LIKE ?)`,
    [`vendor_plan:start:${V.ref}`, `%_${TS}`]);
  return { n: Number(r.n), amt: Number(r.amt) };
};
const memberRevenue = async () => {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS amt FROM platform_revenue
     WHERE revenueRef = ? OR (revenueRef LIKE 'membership:invoice:INV_m%' AND revenueRef LIKE ?)`,
    [`membership:start:${M.ref}`, `%_${TS}`]);
  return { n: Number(r.n), amt: Number(r.amt) };
};

describe('subscription renewals over the webhook route', { skip: !dbAvailable }, () => {
  before(async () => {
    const Plan = (await import('../models/planModel.js')).default;
    const VendorSubscription = (await import('../models/vendorSubscriptionModel.js')).default;
    const MembershipPlan = (await import('../models/membershipPlanModel.js')).default;
    const Membership = (await import('../models/membershipModel.js')).default;

    const [u] = await pool.query(
      `INSERT INTO users (firstName, lastName, email, password, role) VALUES ('Kofi','Renew',?, 'x','vendor')`,
      [`vren_${TS}@test.local`]);
    V.userId = u.insertId;
    const [v] = await pool.query(
      `INSERT INTO vendors (userId, businessName, status, platformFeeRate, originVerified) VALUES (?, 'Renew Looms', 'approved', 0.1000, 1)`,
      [V.userId]);
    V.vendorId = v.insertId;
    const plan = await Plan.create({
      slug: `vren_${TS}`, name: 'Renew Pro', price: V.price, commissionRate: 0.08,
      billingInterval: 'monthly', paystackPlanCode: V.planCode, isActive: true, isPublic: true,
    });
    V.planId = plan.id;
    const sub = await VendorSubscription.create({
      vendorId: V.userId, planId: V.planId, priceAtSubscribe: V.price, commissionRateAtSubscribe: 0.08,
      currency: 'GHS', billingInterval: 'monthly', startReference: V.ref,
    });
    V.subId = sub.id;

    const [mu] = await pool.query(
      `INSERT INTO users (firstName, lastName, email, password, role) VALUES ('Esi','Club',?, 'x','customer')`,
      [`mren_${TS}@test.local`]);
    M.userId = mu.insertId;
    const mplan = await MembershipPlan.create({
      slug: `mren_${TS}`, name: 'Renew Gold', price: M.price, discountPercent: 8,
      billingInterval: 'monthly', paystackPlanCode: M.planCode, isActive: true, isPublic: true,
    });
    M.planId = mplan.id;
    const m = await Membership.create({
      userId: M.userId, planId: M.planId, priceAtSubscribe: M.price, discountPercentAtSubscribe: 8,
      currency: 'GHS', billingInterval: 'monthly', startReference: M.ref,
    });
    M.membershipId = m.id;

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const paymentRoutes = (await import('../routes/paymentRoutes.js')).default;
    const { startServer } = await import('./helpers/httpHarness.js');
    const app = express();
    app.use(express.json({ verify: (req, res, buf) => { req.rawBody = Buffer.from(buf); } }));
    app.use(cookieParser());
    app.use('/api/payments', paymentRoutes);
    app.use((err, req, res, next) => { void next; res.status(500).json({ message: err.message }); });
    server = await startServer(app);

    const { default: axios } = await import('axios');
    mock.method(axios, 'get', async () => ({ data: { status: false, data: null } }));
    mock.method(axios, 'post', async () => { throw new Error('no outbound Paystack calls in this suite'); });
  });

  after(async () => {
    mock.restoreAll();
    if (server) await server.close();
    if (!pool) return;
    const like = `%_${TS}`;
    await pool.query(
      `DELETE FROM platform_revenue WHERE revenueRef IN (?, ?)
         OR ((revenueRef LIKE 'vendor_plan:invoice:%' OR revenueRef LIKE 'membership:invoice:%') AND revenueRef LIKE ?)`,
      [`vendor_plan:start:${V.ref}`, `membership:start:${M.ref}`, like]).catch(() => {});
    await pool.query(`DELETE FROM webhook_events WHERE reference IN (?, ?) OR reference LIKE ?`,
      [V.ref, M.ref, like]).catch(() => {});
    await pool.query(`DELETE FROM webhook_events WHERE reference LIKE ? OR reference LIKE ?`,
      [`%${V.sub}%`, `%${M.sub}%`]).catch(() => {});
    if (V.subId) await pool.query('DELETE FROM vendor_subscriptions WHERE id = ?', [V.subId]).catch(() => {});
    if (V.vendorId) await pool.query('DELETE FROM vendors WHERE id = ?', [V.vendorId]).catch(() => {});
    if (V.planId) await pool.query('DELETE FROM plans WHERE id = ?', [V.planId]).catch(() => {});
    if (M.membershipId) await pool.query('DELETE FROM memberships WHERE id = ?', [M.membershipId]).catch(() => {});
    if (M.planId) await pool.query('DELETE FROM membership_plans WHERE id = ?', [M.planId]).catch(() => {});
    for (const id of [V.userId, M.userId]) if (id) await pool.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    await pool.end().catch(() => {});
  });

  const vendorSub = async () => {
    const [[row]] = await pool.query('SELECT status, lastPaymentAt FROM vendor_subscriptions WHERE id = ?', [V.subId]);
    return row;
  };

  test('vendor: first charge activates and books the plan fee once (replay is a no-op)', async () => {
    const charge = { event: 'charge.success', data: { reference: V.ref, amount: V.price * 100, status: 'success', customer: { customer_code: V.cust }, paid_at: '2027-01-01T09:00:00.000Z' } };
    assert.equal((await post(charge)).status, 200);
    assert.equal((await vendorSub()).status, 'active');
    assert.equal((await post(charge)).status, 200); // Paystack redelivery

    const r = await vendorRevenue();
    assert.deepEqual(r, { n: 1, amt: V.price });
  });

  test('vendor: links the Paystack subscription code', async () => {
    const res = await post({ event: 'subscription.create', data: { subscription_code: V.sub, email_token: 'tok', customer: { customer_code: V.cust }, plan: { plan_code: V.planCode } } });
    assert.equal(res.status, 200);
    const [[row]] = await pool.query('SELECT paystackSubscriptionCode FROM vendor_subscriptions WHERE id = ?', [V.subId]);
    assert.equal(row.paystackSubscriptionCode, V.sub);
  });

  test('vendor: month-2 AND month-3 renewals are both processed (not "duplicate")', async () => {
    const m2 = await post(invoiceEvent('invoice.update', { invoiceCode: INV('v2'), subCode: V.sub, status: 'success', amountGhs: V.price, paidAt: '2027-02-01T09:00:00.000Z' }));
    assert.equal(m2.status, 200);
    assert.notEqual(m2.text, 'Duplicate ignored');
    assert.deepEqual(await vendorRevenue(), { n: 2, amt: V.price * 2 });

    const m3 = await post(invoiceEvent('invoice.update', { invoiceCode: INV('v3'), subCode: V.sub, status: 'success', amountGhs: V.price, paidAt: '2027-03-01T09:00:00.000Z' }));
    assert.equal(m3.status, 200);
    assert.notEqual(m3.text, 'Duplicate ignored', 'a new month under the same subscription is not a duplicate');
    assert.deepEqual(await vendorRevenue(), { n: 3, amt: V.price * 3 });
    assert.equal(new Date((await vendorSub()).lastPaymentAt).toISOString().slice(0, 10), '2027-03-01');
  });

  test('vendor: invoice.create + invoice.update for the same paid invoice books once', async () => {
    const res = await post(invoiceEvent('invoice.create', { invoiceCode: INV('v3'), subCode: V.sub, status: 'success', amountGhs: V.price, paidAt: '2027-03-01T09:00:00.000Z' }));
    assert.equal(res.status, 200);
    assert.deepEqual(await vendorRevenue(), { n: 3, amt: V.price * 3 });
  });

  test('vendor: a failed month then a paid retry of the same invoice unlocks the vendor', async () => {
    const failed = await post(invoiceEvent('invoice.payment_failed', { invoiceCode: INV('v4'), subCode: V.sub, status: 'failed', amountGhs: V.price }));
    assert.equal(failed.status, 200);
    assert.equal((await vendorSub()).status, 'past_due');

    // Later failure in another month is also seen (was ignored forever before).
    // Then Paystack's retry of INV_v4 succeeds:
    const paidRetry = await post(invoiceEvent('invoice.update', { invoiceCode: INV('v4'), subCode: V.sub, status: 'success', amountGhs: V.price, paidAt: '2027-04-03T09:00:00.000Z' }));
    assert.equal(paidRetry.status, 200);
    assert.equal((await vendorSub()).status, 'active', 'a vendor who paid must not stay locked');
    assert.deepEqual(await vendorRevenue(), { n: 4, amt: V.price * 4 });

    // Second failure in a different month still flips to past_due.
    const failed5 = await post(invoiceEvent('invoice.payment_failed', { invoiceCode: INV('v5'), subCode: V.sub, status: 'failed', amountGhs: V.price }));
    assert.equal(failed5.status, 200);
    assert.notEqual(failed5.text, 'Duplicate ignored');
    assert.equal((await vendorSub()).status, 'past_due');
  });

  test('vendor: exact redelivery of a processed invoice is ignored and books nothing', async () => {
    const res = await post(invoiceEvent('invoice.update', { invoiceCode: INV('v4'), subCode: V.sub, status: 'success', amountGhs: V.price, paidAt: '2027-04-03T09:00:00.000Z' }));
    assert.equal(res.status, 200);
    assert.equal(res.text, 'Duplicate ignored');
    assert.deepEqual(await vendorRevenue(), { n: 4, amt: V.price * 4 });
  });

  test('Kente Club: first charge + two renewals book exactly three fees; duplicates book none', async () => {
    const charge = { event: 'charge.success', data: { reference: M.ref, amount: M.price * 100, status: 'success', customer: { customer_code: M.cust }, paid_at: '2027-01-05T09:00:00.000Z' } };
    assert.equal((await post(charge)).status, 200);
    assert.equal((await post(charge)).status, 200);
    assert.deepEqual(await memberRevenue(), { n: 1, amt: M.price });

    await post({ event: 'subscription.create', data: { subscription_code: M.sub, email_token: 'tok', customer: { customer_code: M.cust }, plan: { plan_code: M.planCode } } });

    const m2 = invoiceEvent('invoice.update', { invoiceCode: INV('m2'), subCode: M.sub, status: 'success', amountGhs: M.price, paidAt: '2027-02-05T09:00:00.000Z' });
    assert.equal((await post(m2)).status, 200);
    // Same paid invoice announced as invoice.create too, and a redelivery.
    assert.equal((await post({ ...m2, event: 'invoice.create' })).status, 200);
    assert.equal((await post(m2)).status, 200);
    assert.deepEqual(await memberRevenue(), { n: 2, amt: M.price * 2 });

    const m3 = invoiceEvent('invoice.update', { invoiceCode: INV('m3'), subCode: M.sub, status: 'success', amountGhs: M.price, paidAt: '2027-03-05T09:00:00.000Z' });
    const res3 = await post(m3);
    assert.equal(res3.status, 200);
    assert.notEqual(res3.text, 'Duplicate ignored');
    assert.deepEqual(await memberRevenue(), { n: 3, amt: M.price * 3 });
  });

  test('renewal charge.success (Paystack ref, our plan) is acknowledged at once, not retried as an order', async () => {
    // Per Paystack docs each billing cycle sends invoice.create → charge.success
    // (Paystack's own reference) → invoice.update. That charge matches no order.
    for (const [planCode, tag] of [[V.planCode, 'v'], [M.planCode, 'm']]) {
      const reference = `psk_renewal_${tag}_${TS}`;
      const started = Date.now();
      const res = await post({
        event: 'charge.success',
        data: { reference, amount: 7000, currency: 'GHS', status: 'success', plan: { plan_code: planCode, name: 'x' } },
      });
      assert.equal(res.status, 200, `${tag}: renewal charge must not 500 (Paystack would redeliver it)`);
      assert.equal(res.text, 'Subscription renewal charge acknowledged');
      assert.ok(Date.now() - started < 1000, 'no order retry loop (that loop waits ~15s)');
      const [[row]] = await pool.query(
        `SELECT processing_status FROM webhook_events WHERE event = 'charge.success' AND reference = ?`, [reference]);
      assert.equal(row.processing_status, 'processed');
    }
    // It books no revenue itself (invoice.update does) — totals unchanged.
    assert.deepEqual(await vendorRevenue(), { n: 4, amt: V.price * 4 });
    assert.deepEqual(await memberRevenue(), { n: 3, amt: M.price * 3 });
  });

  test('a charge whose plan code is not ours is NOT short-circuited (order logic still runs)', async () => {
    const { isSubscriptionRenewalCharge } = await import('../Services/subscriptionRevenueService.js');
    assert.equal(await isSubscriptionRenewalCharge({ plan: {} }), false, 'ordinary order charges carry an empty plan');
    assert.equal(await isSubscriptionRenewalCharge({ plan: null }), false);
    assert.equal(await isSubscriptionRenewalCharge({ plan: { plan_code: `PLN_not_ours_${TS}` } }), false);
    assert.equal(await isSubscriptionRenewalCharge({ plan: { plan_code: V.planCode } }), true);
    assert.equal(await isSubscriptionRenewalCharge({ plan: M.planCode }), true);
  });

  test('a renewal charged at a different price books the amount actually charged', async () => {
    const res = await post(invoiceEvent('invoice.update', { invoiceCode: INV('m4'), subCode: M.sub, status: 'success', amountGhs: 95.5, paidAt: '2027-04-05T09:00:00.000Z' }));
    assert.equal(res.status, 200);
    assert.deepEqual(await memberRevenue(), { n: 4, amt: M.price * 3 + 95.5 });
  });
});
