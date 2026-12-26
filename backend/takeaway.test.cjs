// Run after npm run build with node --test takeaway.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');

test('takeaway orders settle once and leave the pending list', { timeout: 45000 }, async t => {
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

  // Ten independent Socket.IO sessions on the same store over Engine.IO polling.
  const endpoint = 'http://127.0.0.1:' + port + '/socket.io/?EIO=4&transport=polling';
  async function connect() {
    const hello = await (await fetch(endpoint)).text();
    const sid = JSON.parse(hello.slice(1)).sid;
    const url = endpoint + '&sid=' + sid;
    const send = body => fetch(url, {method:'POST',body}).then(r => r.text());
    const read = async () => (await (await fetch(url, {signal:AbortSignal.timeout(5000)})).text()).split('\x1e');
    await send('40/realtime,{"storeId":"store-1"}');
    assert.ok((await read()).some(packet => packet.startsWith('40/realtime,')));
    return {sid, read, send};
  }
  const devices = await Promise.all(Array.from({length:10},connect));
  assert.equal(new Set(devices.map(d=>d.sid)).size,10);
  const ticket = await create();
  const route = '/orders/' + ticket.id;
  await Promise.all(devices.map((_,index) => request(route+'/items',{
    items:[{productName:'Extra '+index,price:10000,qty:1}],sendToKitchen:true
  })));
  await Promise.all(devices.map(async () => {
    const current = (await request('/orders/takeaway')).data.find(o=>o.id===ticket.id);
    assert.equal(current.total,200000);
    assert.equal(current.items.length,11);
    assert.equal(new Set(current.items.map(i=>i.productName)).size,11);
  }));
  const responses=await Promise.all(devices.map(()=>fetch('http://127.0.0.1:'+port+'/api/v1'+route+'/pay',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method:'CASH',amount:200000})
  })));
  assert.equal(responses.filter(r=>r.status===200).length,1);
  assert.equal(responses.filter(r=>r.status===409).length,9);
  await Promise.all(devices.map(async device=>{
    const seen=[];
    for(let n=0;n<30 && !seen.includes('PAID');n++){
      for(const packet of await device.read()){
        if(packet==='2') await device.send('3');
        if(!packet.startsWith('42/realtime,'))continue;
        const [event,order]=JSON.parse(packet.slice('42/realtime,'.length));
        if(event==='order.updated' && order.id===ticket.id)seen.push(order.status==='PAID'?'PAID':order.items.length);
      }
    }
    assert.ok(seen.includes(11) && seen.includes('PAID'));
    assert.equal((await request('/orders/takeaway')).activeCount,0);
    await device.send('1');
  }));
  assert.equal((await request(route)).payments.length,1);
  await request(route+'/items',{items},409);
  t.diagnostic('10/10 devices synced, 10 concurrent additions, 1 payment, 9 duplicate payments rejected');
});
