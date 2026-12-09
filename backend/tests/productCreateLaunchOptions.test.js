// FILE LOCATION: backend/tests/productCreateLaunchOptions.test.js
// DESCRIPTION: Wholesale / pre-order / group-buy options are saved when a
//   product is CREATED, not only on a later edit. Previously the create INSERT
//   used a fixed column list that left them out, so a vendor who ticked
//   "pre-order" on a new product silently got an ordinary product.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

let pool = null;
let dbAvailable = true;
try { pool = (await import('../config/db.js')).default; await pool.query('SELECT 1'); } catch { dbAvailable = false; }

const { createVendorProduct } = await import('../controllers/vendorController.js');

const TS = Date.now();
const fx = { userId: null, vendorRowId: null, productIds: [] };
const mockRes = () => { const r = { statusCode: 200, body: undefined }; r.status = (c) => { r.statusCode = c; return r; }; r.json = (p) => { r.body = p; return r; }; return r; };

const read = async (id) => {
  const [[row]] = await pool.query(
    `SELECT wholesaleEnabled, wholesaleMinQty, isPreorder,
            DATE_FORMAT(preorderAvailableOn, '%Y-%m-%d') AS preorderAvailableOn,
            groupBuyTarget, DATE_FORMAT(groupBuyDeadline, '%Y-%m-%d') AS groupBuyDeadline, groupBuyStatus,
            approvalStatus
     FROM product WHERE id = ?`, [id]);
  return row;
};

const create = async (extra) => {
  const res = mockRes();
  await createVendorProduct({
    user: { id: fx.userId, role: 'vendor' },
    body: {
      title: `Launch Kente ${TS}`, img: 'l.jpg', price: 300, category: 'kente', stock: 20,
      description: 'Hand-woven Adweneasa strip cloth.', colors: ['gold', 'green'], threadTypes: ['silk'],
      ...extra,
    },
  }, res);
  if (res.body?.product?.id) fx.productIds.push(res.body.product.id);
  return res;
};

after(async () => {
  if (!dbAvailable) return;
  for (const id of fx.productIds) await pool.query('DELETE FROM product WHERE id = ?', [id]).catch(() => {});
  if (fx.vendorRowId) await pool.query('DELETE FROM vendors WHERE id = ?', [fx.vendorRowId]).catch(() => {});
  if (fx.userId) await pool.query('DELETE FROM users WHERE id = ?', [fx.userId]).catch(() => {});
  await pool.end().catch(() => {});
});

describe('product create saves launch options', { skip: !dbAvailable }, () => {
  before(async () => {
    const [u] = await pool.query(
      `INSERT INTO users (firstName,lastName,email,password,role) VALUES ('Launch','Weaver',?, 'x','vendor')`,
      [`launch_${TS}@t.local`]);
    fx.userId = u.insertId;
    const [v] = await pool.query(
      `INSERT INTO vendors (userId, businessName, status, platformFeeRate, originVerified) VALUES (?, 'Launch Looms', 'approved', 0.1, 1)`,
      [fx.userId]);
    fx.vendorRowId = v.insertId;
  });

  test('wholesale, pre-order and group-buy set on create are persisted', async () => {
    const res = await create({
      wholesaleEnabled: true, wholesalePrice: 220, wholesaleMinQty: 10,
      isPreorder: true, preorderAvailableOn: '2027-02-14',
      groupBuyTarget: 15, groupBuyDeadline: '2027-01-31',
    });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const p = await read(res.body.product.id);
    assert.equal(p.approvalStatus, 'pending', 'vendor products still go through moderation');
    assert.equal(p.wholesaleEnabled, 1);
    assert.equal(p.wholesaleMinQty, 10);
    assert.equal(p.isPreorder, 1);
    assert.equal(p.preorderAvailableOn, '2027-02-14');
    assert.equal(p.groupBuyTarget, 15);
    assert.equal(p.groupBuyDeadline, '2027-01-31');
    assert.equal(p.groupBuyStatus, 'pending', 'a target + deadline starts the campaign');
    // The response carries the saved options too.
    assert.equal(Number(res.body.product.isPreorder), 1);
  });

  test('a product created without the options stays an ordinary product', async () => {
    const res = await create({});
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const p = await read(res.body.product.id);
    assert.ok(!p.wholesaleEnabled);
    assert.ok(!p.isPreorder);
    assert.equal(p.groupBuyTarget, null);
    assert.equal(p.groupBuyStatus, null);
  });

  test('unticked options with leftover values are normalised (no stray campaign)', async () => {
    const res = await create({ wholesaleEnabled: false, wholesaleMinQty: '', isPreorder: false, preorderAvailableOn: '', groupBuyTarget: '', groupBuyDeadline: '' });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const p = await read(res.body.product.id);
    assert.equal(p.wholesaleEnabled, 0);
    assert.equal(p.wholesaleMinQty, null);
    assert.equal(p.isPreorder, 0);
    assert.equal(p.preorderAvailableOn, null);
    assert.equal(p.groupBuyStatus, null);
  });
});
