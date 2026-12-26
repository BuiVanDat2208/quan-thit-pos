// Run after npm run build with node --test takeaway.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');

test('takeaway orders settle once and leave the pending list', { timeout: 20000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pos-test-'));
  const port = 32000 + (process.pid % 10000);
  const child = spawn(process.execPath, [join(__dirname, 'demo-server.js')], {
    env: { PORT: String(port), DATA_FILE: join(dir, 'data.json') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    if (chunk.toString().includes('localhost:')) break;
  }
  async function request(path, body, status = 200) {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, body && {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  const create = () => request('/orders', {
    orderType: 'TAKEAWAY', items: [{ productName: 'A', qty: 2, price: 50000 }],
  }, 201);
  for (const method of ['CASH', 'CARD', 'VIETQR']) {
    const order = await create();
    const url = '/orders/' + order.id;
    assert.equal((await request('/orders/takeaway')).activeCount, 1);
    for (const amount of [0, 80000, 100000]) {
      await request(url + '/pay', { method, amount, discount: 10000 }, 409);
    }
    assert.equal((await request(url)).total, 100000);
    const payment = { method, amount: 90000, discount: 10000 };
    const paid = await request(url + '/pay', payment);
    assert.equal(paid.status, 'PAID');
    assert.equal(paid.paid, 90000);
    assert.equal(paid.debt, 0);
    await request(url + '/pay', payment, 409);
    await request(url + '/vietqr', {}, 409);
    assert.equal((await request(url)).payments.length, 1);
    assert.equal((await request('/orders/takeaway')).data.length, 0);
  }
  for (const prefix of ['', 'QT']) {
    const order = await create();
    const url = '/orders/' + order.id;
    const qr = await request(url + '/vietqr', {
      amount: 90000, discountType: 'PERCENT', discountPercent: 10,
    });
    assert.equal(qr.content, order.code);
    for (const [amount, expected] of [[80000, false], [90000, true], [90000, false]]) {
      const result = await request('/webhooks/sepay', { content: prefix + qr.content, amount });
      assert.equal(result.matched, expected);
    }
    assert.equal((await request(url)).payments.length, 1);
  }
  assert.equal((await request('/orders/takeaway?status=PAID')).data.length, 5);
  assert.equal((await request('/orders/takeaway')).activeCount, 0);
  // Two devices looking at the same bill. A stale retry must not affect the next guest.
  const items = [{ productName: 'A', qty: 1, price: 89000 }, { productName: 'B', qty: 1, price: 178000 }];
  const takeaway = await request('/orders', { orderType: 'TAKEAWAY', items }, 201);
  const settle = { method: 'CASH', amount: 267000, settle: true };
  const checkout = id => '/orders/' + id + '/pay';
  await request(checkout(takeaway.id), { ...settle, amount: 0 }, 409);
  assert.equal((await request('/orders/takeaway')).activeCount, 1);
  await request(checkout(takeaway.id), settle);
  assert.equal((await request('/orders/takeaway')).activeCount, 0);
  await request(checkout(takeaway.id), settle, 409);
  const table = await request('/tables', { name: 'Sân 1' }, 201);
  const open = () => request('/orders', { tableId: table.id, orderType: 'DINE_IN', items }, 201);
  const current = async () => (await request('/tables')).data.find(t => t.id === table.id);
  const bill = await open();
  assert.equal((await current()).activeOrderId, bill.id);
  await request(checkout(bill.id), { ...settle, amount: 0 }, 409);
  await request(checkout(bill.id), { ...settle, amount: 89000 }, 409);
  assert.equal((await current()).status, 'OCCUPIED');
  const receipt = await request(checkout(bill.id), settle);
  assert.equal(receipt.status, 'PAID');
  assert.equal(receipt.paid, 267000);
  assert.equal((await current()).status, 'EMPTY');
  const next = await open();
  await request(checkout(bill.id), settle, 409);
  assert.equal((await current()).activeOrderId, next.id);
});
