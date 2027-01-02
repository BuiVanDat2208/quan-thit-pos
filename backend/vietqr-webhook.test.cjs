const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quanthit-webhook-test-'));
  const port = 3900 + Math.floor(Math.random() * 800);
  const ownerPassword = 'TestOwnerPass2027!';
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_FILE: path.join(dir, 'db.json'),
    POS_OWNER_EMAIL: 'owner@quanthit.test',
    POS_OWNER_PASSWORD: ownerPassword,
    POS_BANK_BIN: '970422',
    POS_BANK_ACCOUNT: '6522082003',
    DATABASE_URL: '',
    POS_WEBHOOK_SECRET: '',
    DEMO_AUTO_CONFIRM_VIETQR: 'false',
  };
  const proc = spawn(process.execPath, [path.join(__dirname, 'demo-server.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${port}/api/v1`;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 150));
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // wait
    }
  }
  if (!ready) {
    proc.kill();
    throw new Error('Server failed to start within timeout');
  }
  return {
    baseUrl,
    port,
    stop: () => {
      proc.kill();
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    },
  };
}

async function apiReq(baseUrl, endpoint, { method = 'GET', token, headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('VietQR SePay webhook auto-completes Dine-in & Takeaway bills with surcharge', async () => {
  const srv = await startServer();
  try {
    // 1. Login as Owner
    const login = await apiReq(srv.baseUrl, '/auth/login', {
      method: 'POST',
      body: { identifier: 'owner@quanthit.test', password: 'TestOwnerPass2027!' },
    });
    assert.equal(login.status, 200, `Login failed: ${JSON.stringify(login.data)}`);
    const token = login.data.accessToken;
    assert.ok(token);

    // 2. Check webhook status before configuring secret
    const statusBefore = await apiReq(srv.baseUrl, '/bank-accounts/webhook-status', { token });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.configured, false);

    // 3. Configure webhookSecret on default bank account
    const banksRes = await apiReq(srv.baseUrl, '/bank-accounts', { token });
    const banks = banksRes.data.data || banksRes.data;
    assert.ok(Array.isArray(banks) && banks.length > 0);
    const defaultBank = banks.find((b) => b.isDefault) || banks[0];

    const secret = 'SePay_Real_Key_2027_Test';
    const patchBank = await apiReq(srv.baseUrl, `/bank-accounts/${defaultBank.id}`, {
      method: 'PATCH',
      token,
      body: { provider: 'SEPAY', webhookSecret: secret },
    });
    assert.equal(patchBank.status, 200);
    // Security: webhookSecret must NOT be leaked in JSON response
    assert.equal(patchBank.data.webhookSecret, undefined);

    const statusAfter = await apiReq(srv.baseUrl, '/bank-accounts/webhook-status', { token });
    assert.equal(statusAfter.data.configured, true);
    assert.equal(statusAfter.data.source, 'bank-account');

    // 4. Unauthorized webhook must return 401 and record AUTH_FAILED log
    const badWh = await apiReq(srv.baseUrl, '/webhooks/sepay', {
      method: 'POST',
      headers: { Authorization: 'Apikey wrong-key' },
      body: { id: 1001, transferType: 'in', transferAmount: 100000, content: 'QT1001' },
    });
    assert.equal(badWh.status, 401);

    // 5. Create Dine-in order on Table 1 WITH Surcharge (+15,000đ)
    const tablesRes = await apiReq(srv.baseUrl, '/tables', { token });
    const tables = tablesRes.data.data || tablesRes.data;
    let table1 = tables[0];
    if (!table1) {
      const createdTbl = await apiReq(srv.baseUrl, '/tables', {
        method: 'POST',
        token,
        body: { name: 'Bàn 01', area: 'Ngoài sân' },
      });
      assert.equal(createdTbl.status, 201);
      table1 = createdTbl.data;
    }
    assert.ok(table1);

    const createOrder = await apiReq(srv.baseUrl, '/orders', {
      method: 'POST',
      token,
      body: {
        orderType: 'DINE_IN',
        tableId: table1.id,
        tableName: table1.name,
        surcharge: 15000,
        surchargeNote: 'Mua thêm đá + khăn',
        items: [{ productId: 'p1', productName: 'Bò nhỏ', price: 89000, qty: 2 }],
      },
    });
    assert.equal(createOrder.status, 201);
    const order1 = createOrder.data;
    assert.equal(order1.subtotal, 178000);
    assert.equal(order1.surcharge, 15000);
    assert.equal(order1.total, 193000);
    assert.equal(order1.status, 'PENDING_PAYMENT');

    // 6. Generate VietQR for order1
    const qrRes = await apiReq(srv.baseUrl, `/orders/${order1.id}/vietqr`, {
      method: 'POST',
      token,
      body: { amount: 193000, settle: true, surcharge: 15000, surchargeNote: 'Mua thêm đá + khăn' },
    });
    assert.equal(qrRes.status, 200);
    assert.ok(qrRes.data.qrString.includes('193000'));

    // 7. Send real SePay webhook with lowercase 'apikey' header, 'SMS...' prefix before QT code, and leading-zero STK!
    const sepayWh = await apiReq(srv.baseUrl, '/webhooks/sepay', {
      method: 'POST',
      headers: { Authorization: `apikey ${secret}` },
      body: {
        id: 987654321,
        gateway: 'MBBank',
        transactionDate: '2027-01-02 14:25:00',
        accountNumber: `0${defaultBank.accountNo}`,
        code: null,
        content: `SMS889900 MBVCB.88990011.${order1.code}.CT tu khach hang`,
        transferType: 'in',
        transferAmount: 193000,
        referenceCode: 'FT2700299999',
      },
    });
    assert.equal(sepayWh.status, 200);
    assert.equal(sepayWh.data.matched, true);
    assert.equal(sepayWh.data.orderCode, order1.code);

    // 8. Verify order is PAID, table is EMPTY, and polling GET /orders/:id sees PAID
    const orderAfter = await apiReq(srv.baseUrl, `/orders/${order1.id}`, { token });
    assert.equal(orderAfter.status, 200);
    assert.equal(orderAfter.data.status, 'PAID');
    assert.equal(orderAfter.data.paid, 193000);
    assert.equal(orderAfter.data.debt, 0);

    const tablesAfter = await apiReq(srv.baseUrl, '/tables', { token });
    const t1After = (tablesAfter.data.data || tablesAfter.data).find((t) => t.id === table1.id);
    assert.equal(t1After.status, 'EMPTY');
    assert.equal(t1After.activeOrderId, null);

    // 9. Duplicate SePay webhook must be ignored (idempotent)
    const dupWh = await apiReq(srv.baseUrl, '/webhooks/sepay', {
      method: 'POST',
      headers: { Authorization: `Apikey ${secret}` },
      body: {
        id: 987654321,
        accountNumber: defaultBank.accountNo,
        content: `MBVCB.88990011.${order1.code}`,
        transferType: 'in',
        transferAmount: 193000,
      },
    });
    assert.equal(dupWh.status, 200);
    assert.equal(dupWh.data.matched, false);

    // 10. Takeaway order with surcharge — 1-Link URL (?key=...) with NO Auth header + Static QR exact-amount fallback!
    const createTa = await apiReq(srv.baseUrl, '/orders', {
      method: 'POST',
      token,
      body: {
        orderType: 'TAKEAWAY',
        takeawayCode: 'MV99',
        surcharge: 10000,
        surchargeNote: 'Hộp + Ship',
        items: [{ productId: 'p2', productName: 'Nầm nhỏ', price: 79000, qty: 1 }],
      },
    });
    assert.equal(createTa.status, 201);
    const taOrder = createTa.data;
    assert.equal(taOrder.total, 89000);

    const staticQrWh = await apiReq(
      srv.baseUrl,
      `/webhooks/sepay?key=${encodeURIComponent(secret)}`,
      {
        method: 'POST',
        body: {
          id: 987654322,
          accountNumber: defaultBank.accountNo,
          content: 'NGUYEN VAN A chuyen tien an nuong',
          transferType: 'in',
          transferAmount: 89000,
        },
      },
    );
    assert.equal(staticQrWh.status, 200);
    assert.equal(staticQrWh.data.matched, true);
    assert.equal(staticQrWh.data.orderCode, taOrder.code);

    const taAfter = await apiReq(srv.baseUrl, `/orders/${taOrder.id}`, { token });
    assert.equal(taAfter.data.status, 'PAID');
    assert.equal(taAfter.data.paid, 89000);

    // 11. Verify webhookLogs recorded AUTH_FAILED + 2 MATCHED events
    const finalStatus = await apiReq(srv.baseUrl, '/bank-accounts/webhook-status', { token });
    assert.ok(Array.isArray(finalStatus.data.recentLogs));
    assert.ok(finalStatus.data.recentLogs.some((l) => l.status === 'MATCHED' && l.orderCode === order1.code));
    assert.ok(finalStatus.data.recentLogs.some((l) => l.status === 'MATCHED' && l.orderCode === taOrder.code));
    assert.ok(finalStatus.data.recentLogs.some((l) => l.status === 'AUTH_FAILED'));

    // 12. Verify STAFF can delete/reduce mistakenly added kitchen-sent items on Table & Takeaway
    const staffRes = await apiReq(srv.baseUrl, '/users', {
      method: 'POST',
      token,
      body: {
        name: 'NV Test',
        phone: '0988777666',
        password: 'StaffPass123!',
        role: 'CASHIER',
        confirmPassword: 'TestOwnerPass2027!',
      },
    });
    assert.equal(staffRes.status, 201);
    const staffLogin = await apiReq(srv.baseUrl, '/auth/login', {
      method: 'POST',
      body: { identifier: '0988777666', password: 'StaffPass123!' },
    });
    assert.equal(staffLogin.status, 200);
    const staffToken = staffLogin.data.accessToken;

    const staffTableOrder = await apiReq(srv.baseUrl, `/tables/${table1.id}`, {
      method: 'PATCH',
      token: staffToken,
      body: {
        items: [
          { productId: 'p1', productName: 'Bò nhỏ', price: 89000, qty: 2, sentToKitchen: true },
          { productId: 'p2', productName: 'Món thêm nhầm', price: 79000, qty: 1, sentToKitchen: true },
        ],
        sendToKitchen: true,
      },
    });
    assert.equal(staffTableOrder.status, 200);
    assert.equal(staffTableOrder.data.items.length, 2);

    // Staff removes the mistakenly added item on Table via PATCH /tables/:id
    const afterRemove = await apiReq(srv.baseUrl, `/tables/${table1.id}`, {
      method: 'PATCH',
      token: staffToken,
      body: {
        items: [
          { productId: 'p1', productName: 'Bò nhỏ', price: 89000, qty: 1, sentToKitchen: true },
        ],
      },
    });
    assert.equal(afterRemove.status, 200);
    assert.equal(afterRemove.data.items.length, 1);
    assert.equal(afterRemove.data.items[0].qty, 1);
    assert.equal(afterRemove.data.activeOrder.total, 89000);

    // Staff removes/reduces item directly via PATCH /orders/:id (used by Web Tables & Takeaway delete buttons!)
    const activeOrdId = afterRemove.data.activeOrder.id;
    const patchOrderRes = await apiReq(srv.baseUrl, `/orders/${activeOrdId}`, {
      method: 'PATCH',
      token: staffToken,
      body: {
        items: [
          { productId: 'p1', productName: 'Bò nhỏ', price: 89000, qty: 2, sentToKitchen: true },
          { productId: 'p3', productName: 'Kim chi', price: 20000, qty: 1, sentToKitchen: true },
        ],
      },
    });
    assert.equal(patchOrderRes.status, 200);
    assert.equal(patchOrderRes.data.subtotal, 198000);
    assert.equal(patchOrderRes.data.total, 198000);

    // Delete Kim chi via PATCH /orders/:id -> must return 200 and recalculate total = 178000
    const patchDeleteOne = await apiReq(srv.baseUrl, `/orders/${activeOrdId}`, {
      method: 'PATCH',
      token: staffToken,
      body: {
        items: [
          { productId: 'p1', productName: 'Bò nhỏ', price: 89000, qty: 2, sentToKitchen: true },
        ],
      },
    });
    assert.equal(patchDeleteOne.status, 200);
    assert.equal(patchDeleteOne.data.items.length, 1);
    assert.equal(patchDeleteOne.data.subtotal, 178000);
    assert.equal(patchDeleteOne.data.total, 178000);

    // Delete last remaining item -> cleanly cancels unpaid order and frees table (200, no 500)
    const patchDeleteAll = await apiReq(srv.baseUrl, `/orders/${activeOrdId}`, {
      method: 'PATCH',
      token: staffToken,
      body: { items: [] },
    });
    assert.equal(patchDeleteAll.status, 200);
    assert.equal(patchDeleteAll.data.status, 'CANCELLED');
    assert.equal(patchDeleteAll.data.total, 0);

    // 13. Native Android MB Bank Notification Listener endpoint (/bank-accounts/bank-notification — NO SePay needed!)
    const mbOrderRes = await apiReq(srv.baseUrl, '/orders', {
      method: 'POST',
      token: staffToken,
      body: {
        orderType: 'DINE_IN',
        tableId: table1.id,
        tableName: table1.name,
        items: [{ productId: 'p1', productName: 'Bò to', price: 178000, qty: 1 }],
      },
    });
    assert.equal(mbOrderRes.status, 201);
    const mbOrder = mbOrderRes.data;
    assert.equal(mbOrder.total, 178000);

    // Staff must NOT be able to spoof bank notification (403)
    const spoofRes = await apiReq(srv.baseUrl, '/bank-accounts/bank-notification', {
      method: 'POST',
      token: staffToken,
      body: {
        amount: 178000,
        content: `TK 6522082003|GD: +178,000VND|ND: ${mbOrder.code}`,
        bankApp: 'MB Bank',
      },
    });
    assert.equal(spoofRes.status, 403);

    // Owner Android phone sends real MB Bank notification -> bill auto-completes & table frees!
    const mbNotifyRes = await apiReq(srv.baseUrl, '/bank-accounts/bank-notification', {
      method: 'POST',
      token,
      body: {
        amount: 178000,
        content: `TK 6522082003|GD: +178,000VND 02/01/27 15:52|SD: 9,000,000VND|ND: MBVCB.1234.${mbOrder.code}`,
        bankApp: 'MB Bank',
        accountNumber: '6522082003',
        reference: 'MBAPP_TEST_001',
      },
    });
    assert.equal(mbNotifyRes.status, 200);
    assert.equal(mbNotifyRes.data.matched, true);
    assert.equal(mbNotifyRes.data.orderCode, mbOrder.code);

    const mbOrderAfter = await apiReq(srv.baseUrl, `/orders/${mbOrder.id}`, { token: staffToken });
    assert.equal(mbOrderAfter.data.status, 'PAID');
    assert.equal(mbOrderAfter.data.paid, 178000);
  } finally {
    srv.stop();
  }
});
