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
  const secret=require('node:crypto').randomUUID();
  let bearer='';
  const child = spawn(process.execPath, [join(__dirname, 'demo-server.js')], {
    env: { POS_OWNER_EMAIL:"test@example.test", POS_OWNER_PASSWORD:secret,POS_WEBHOOK_SECRET:secret, POS_BANK_BIN:'970422', POS_BANK_ACCOUNT:'0000000000', PORT: String(port), DATA_FILE: join(dir, 'data.json') },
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
    const response = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
      method: body?'POST':'GET',
      headers: { 'Content-Type': 'application/json', Authorization:path.startsWith('/webhooks/')?'Apikey '+secret:'Bearer '+bearer },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  await request('/orders',undefined,401);
  bearer=(await request('/auth/login',{identifier:'test@example.test',password:secret})).accessToken;
  assert.equal((await request('/staff-invitations/status')).configured,false);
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
      const result = await request('/webhooks/sepay', { content: prefix + qr.content, amount,id:qr.content });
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
    await send('40/realtime,'+JSON.stringify({storeId:'store-1',token:bearer}));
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
  const responses=await Promise.all(Array.from({length:100},()=>fetch('http://127.0.0.1:'+port+'/api/v1'+route+'/pay',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+bearer},body:JSON.stringify({method:'CASH',amount:200000})
  })));
  assert.equal(responses.filter(r=>r.status===200).length,1);
  assert.equal(responses.filter(r=>r.status===409).length,99);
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
  t.diagnostic('10/10 devices synced, 10 concurrent additions, 1 payment, 99 duplicate payments rejected');
});

test('owner daily promotion uses Vietnam day, locks at creation, rejects stale totals', {timeout:20000}, async t => {
  const {writeFileSync} = require('node:fs');
  const dir = mkdtempSync(join(tmpdir(),'daily-pos-'));
  const clock = join(dir,'clock');
  const data = join(dir,'test.json');
  const port = 43000 + process.pid % 9000;
  const password = require('node:crypto').randomUUID();
  const users = ['OWNER','CASHIER','MANAGER'].map(role=>({
    id:role,email:role.toLowerCase()+'@example.test',role,password,active:true
  }));
  writeFileSync(data,JSON.stringify({users,stores:[{id:'store-1'},{id:'store-2'}],orders:[],products:[]}));
  writeFileSync(clock,'2026-12-31T16:59:59.999Z');
  writeFileSync(join(dir,'clock.cjs'),"Date.now=()=>Date.parse(require('node:fs').readFileSync(process.env.TEST_CLOCK,'utf8'))");
  require('node:fs').appendFileSync(join(dir,'clock.cjs'),`;
    global.fetch = async (url, options) => {
      const sms = JSON.parse(options.body);
      if(url!=='https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/' ||
        sms.SmsType!=='2' || !sms.Content.includes(sms.Phone) || !sms.RequestId) throw Error('format');
      const code = sms.Content.match(/tam: ([0-9]{8})/)[1];
      require('node:fs').writeFileSync(process.env.TEST_CLOCK+'.code', code);
      return {ok:true,json:async()=>sms.Phone.endsWith('9')?{CodeResult:'101'}:{CodeResult:'100',SMSID:'mock'}};
    };
  `);
  const child = spawn(process.execPath,['-r',join(dir,'clock.cjs'),join(__dirname,'demo-server.js')],{
    env:{POS_BANK_BIN:'970422',POS_BANK_ACCOUNT:'0000000000',PORT:String(port),DATA_FILE:data,TEST_CLOCK:clock,ESMS_API_KEY:'fake',ESMS_SECRET_KEY:'test',ESMS_BRANDNAME:'mock'},stdio:['ignore','pipe','inherit']
  });
  t.after(async()=>{if(child.exitCode===null){const exit=once(child,'exit');child.kill();await exit}rmSync(dir,{recursive:true,force:true})});
  for await (const chunk of child.stdout.iterator({destroyOnReturn:false})) if(chunk.toString().includes('localhost:'))break;
  let defaultAuth='';
  async function call(path,body,status=200,token=defaultAuth,store='store-1',verb){
    const response = await fetch('http://127.0.0.1:'+port+'/api/v1'+path,{
      method:verb || (body?'POST':'GET'),headers:{'Content-Type':'application/json','X-Store-Id':store,...(token ? {Authorization:'Bearer '+token} : {})},
      body:JSON.stringify(body)
    });
    assert.equal(response.status,status,path);
    return response.json();
  }
  const url='/daily-offer';
  const owner=(await call('/auth/login',{identifier:users[0].email,password})).accessToken;
  defaultAuth=owner;
  const before=await call(url);
  assert.equal(before.day,'2026-12-31');
  const config={...before,percent:10,password};
  await call(url,config,401,'');
  const login=async user=>(await call('/auth/login',{identifier:user.email,password})).accessToken;
  for(const staff of users.slice(1))await call(url,config,403,await login(staff));

  const invite = '/staff-invitations';
  const payload = {name:'Test',phone:'+84900000001',role:'CASHIER',confirmPassword:password};
  await call(invite,payload,401,'');
  await call(invite,payload,403,await login(users[1]));
  await call(invite,{...payload,confirmPassword:'wrong'},403,owner);
  await call(invite,{...payload,phone:'123'},400,owner);
  await call(invite,{...payload,phone:'0900000009'},502,owner);
  const invited = await call(invite,payload,201,owner);
  assert.equal(invited.smsAccepted,true);
  assert.equal(invited.invitation,undefined);
  await call(invite,payload,429,owner);
  const code=()=>require('node:fs').readFileSync(clock+'.code','utf8');
  const temp={identifier:'0900000001',password:code()};
  assert.equal(require('node:fs').readFileSync(data,'utf8').includes(temp.password),false);
  const challenge=await call('/auth/login',temp);
  assert.deepEqual(challenge,{requiresNewPassword:true});
  await call('/auth/login',{...temp,newPassword:temp.password},400);
  const activated=await call('/auth/login',{...temp,newPassword:password});
  assert.equal(activated.user.credential,undefined);
  assert.equal(activated.user.sessions,undefined);
  assert.equal((await call('/auth/me',undefined,200,activated.accessToken)).phone,temp.identifier);
  await call('/auth/login',temp,401);
  await call('/auth/login',{identifier:payload.phone,password});
  const devices=await Promise.all(Array.from({length:10},()=>call('/auth/login',{identifier:payload.phone,password})));
  assert.equal(new Set(devices.map(d=>d.accessToken)).size,10);
  await Promise.all(devices.map(d=>call('/auth/me',undefined,200,d.accessToken)));
  await call('/auth/logout',{},200,devices[0].accessToken);
  await call('/auth/me',undefined,401,devices[0].accessToken);
  await call('/auth/me',undefined,200,devices[1].accessToken);
  await call(invite,payload,409,owner);
  const other={...payload,phone:'0900000002'};
  await call(invite,other,201,owner);
  const attempt={identifier:other.phone,password:code()};
  for(let i=0;i<5;i++)await call('/auth/login',{...attempt,password:'wrong'},401);
  await call('/auth/login',attempt,401);
  writeFileSync(clock,'2026-12-31T17:01:00.000Z');
  await call(invite,other,201,owner);
  writeFileSync(clock,'2026-12-31T17:11:01.000Z');
  await call('/auth/login',{identifier:other.phone,password:code()},401);
  writeFileSync(clock,'2026-12-31T16:59:59.999Z');
  await call(url,{...config,password:'wrong'},403,owner);
  for(const percent of [-1,1.5,100,'10'])await call(url,{...config,percent},400,owner);
  const active=await call(url,config,200,owner);
  assert.equal(active.percent,10);
  await call(url,config,409,owner);
  assert.equal((await call(url,undefined,200,owner,'store-2')).percent,0);
  const items=[{productName:'A',price:89000,qty:1},{productName:'B',price:178000,qty:1}];
  const create={items,orderType:'TAKEAWAY',expectedDailyPercent:10,discount:99000};
  const bill=await call('/orders',create,201);
  assert.equal(bill.discount,26700);
  assert.equal(bill.total,240300);
  const table=await call('/tables',{name:'A'},201);
  const dine=await call('/orders',{...create,orderType:'DINE_IN',tableId:table.id},201);
  assert.equal(dine.total,240300);
  await call('/orders',{...create,orderType:'DINE_IN',tableId:table.id},409);
  const off=await call(url,{...active,percent:0,password},200,owner);
  assert.equal(off.percent,0);
  assert.equal((await call('/orders',{items,expectedDailyPercent:0},201)).total,267000);
  await call(url,{...off,percent:10,password},200,owner);
  assert.equal((await call('/orders/'+dine.id)).total,240300);
  const path='/orders/'+bill.id;
  await call(path+'/pay',{method:'CASH',amount:200000,discount:67000},409);
  await call(path+'/vietqr',{amount:267000},409);
  writeFileSync(clock,'2026-12-31T17:00:00.000Z');
  assert.equal((await call(url)).percent,0);
  await call('/orders',create,409);
  const plain=await call('/orders',{items,orderType:'TAKEAWAY',expectedDailyPercent:0},201);
  assert.equal(plain.total,267000);
  const added=await call(path+'/items',{items:[{productName:'C',price:10005,qty:1}]});
  assert.equal(added.discount,27701);
  assert.equal(added.total,249304);
  const paid=await call(path+'/pay',{amount:249304,method:'CASH',discount:0});
  assert.equal(paid.status,'PAID');
  assert.equal(paid.discount,27701);
  await call(path+'/refund',{},410,owner);
  await call(path+'/cancel',{},409,owner);
  assert.equal((await call(path)).status,'PAID');
  const sync=async(token=owner,store='store-1')=>call('/sync/realtime-state',undefined,200,token,store);
  const beforeRead=(await sync()).notifications;
  const receipt=beforeRead.find(n=>n.orderId===bill.id && n.type==='PAYMENT_RECEIVED');
  assert.ok(receipt && !receipt.read);
  for (const line of ['A','B','C','27.701','249.304']) assert.ok(receipt.receipt.includes(line));
  const ids=beforeRead.map(n=>n.id);
  const mutate=(action,token=owner,store='store-1')=>call('/notifications/state',{action,ids},200,token,store);
  await call('/notifications/state',{action:'clear',ids},401,'');
  await mutate('clear',owner,'store-2');
  assert.equal((await sync()).notifications.length,ids.length);
  await mutate('read');
  assert.ok((await sync()).notifications.every(n=>n.read && n.isRead));
  assert.ok((await sync(devices[1].accessToken)).notifications.every(n=>!n.read));
  assert.equal((await call('/orders/'+dine.id+'/pay',{method:'CARD',amount:240300})).status,'PAID');
  await call('/orders/'+dine.id+'/items',{items},409);
  await mutate('clear');
  await mutate('read');
  const reload=await sync(await login(users[0]));
  assert.ok(reload.hiddenIds.includes(receipt.id));
  assert.equal(reload.notifications.length,1);
  assert.equal(reload.notifications[0].orderId,dine.id);
  assert.equal(reload.notifications[0].read,false);
  assert.ok((await sync(devices[1].accessToken)).notifications.some(n=>n.id===receipt.id));
  assert.equal((await call(path)).paid,249304);
  t.diagnostic('Receipts, old-client refund rejection, read, clear, account isolation, reload and concurrent new payment passed');
  const today = await call(url);
  const deal = await call(url,{...today,password,percent:15},200,owner);
  const reserved = await call('/orders',{items,orderType:'TAKEAWAY',expectedDailyPercent:15},201);
  const remove = {...deal,password,percent:0,action:'delete'};
  await call(url,remove,403,devices[1].accessToken);
  const deleted=await call(url,remove,200,owner);
  assert.equal(deleted.percent,0);
  assert.equal(deleted.canDelete,false);
  await call(url,remove,409,owner);
  assert.equal((await call('/orders/'+reserved.id)).total,226950);
  assert.equal((await call('/orders',{items,orderType:'TAKEAWAY',expectedDailyPercent:0},201)).total,267000);

  const employee=activated.user.id;
  const bankPath='/salary-account/'+employee;
  const bank={bankBin:'970422',accountNo:'001234567890',accountName:'TEST USER',revision:'',confirmPassword:password};
  await call(bankPath,undefined,403,devices[1].accessToken);
  await call(bankPath,bank,403,devices[1].accessToken,'store-1','PUT');
  await call(bankPath,{...bank,accountNo:'invalid'},400,owner,'store-1','PUT');
  await call(bankPath,bank,200,owner,'store-1','PUT');
  await call(bankPath,bank,409,owner,'store-1','PUT');
  assert.ok(!JSON.stringify(await call('/users',undefined,200,owner)).includes(bank.accountNo));
  const amount=2589000,month='2027-01';
  const payroll=await call('/payroll',{month,userId:employee,baseRate:amount,salaryType:'CO_DINH'},201,owner);
  const payPath='/payroll/'+payroll.id;
  const request={userId:employee,amount,month};
  await call(payPath+'/transfer',request,403,devices[1].accessToken);
  await call(payPath+'/transfer',{...request,amount:1},409,owner);
  const preview=await call(payPath+'/transfer',request,200,owner);
  assert.equal(preview.accountNo,bank.accountNo);
  assert.equal(preview.amount,amount);
  assert.match(preview.qrDataUrl,/^data:image\/png;base64,/);
  const confirm={...request,method:'VIETQR',revision:preview.revision,confirmed:true};
  await call(payPath+'/pay',{...confirm,confirmed:false},409,owner);
  await call(bankPath,{...bank,revision:preview.revision,accountNo:'000987654321'},200,owner,'store-1','PUT');
  await call(payPath+'/pay',confirm,409,owner);
  confirm.revision=(await call(payPath+'/transfer',request,200,owner)).revision;
  const paidSalary=await call(payPath+'/pay',confirm,200,owner);
  assert.equal(paidSalary.cashbookEntry.method,'VIETQR');
  assert.equal(paidSalary.cashbookEntry.amount,amount);
  await call(payPath+'/pay',confirm,409,owner);
  assert.equal((await call('/cashbook',undefined,200,owner)).data.filter(e=>e.payrollId===payroll.id).length,1);
  const device={...payload,delivery:'device',phone:'0900000009'};
  writeFileSync(clock,'2027-01-01T10:00:00.000Z');
  await call(invite,device,403,devices[1].accessToken);
  const draft=await call(invite,device,201,owner);
  assert.equal(draft.smsAccepted,false);
  assert.equal(draft.draft.phone,device.phone);
  const extract=d=>d.draft.body.match(/tam: (\d{8})/)[1];
  const first={identifier:device.phone,password:extract(draft)};
  assert.deepEqual(await call('/auth/login',first),{requiresNewPassword:true});
  await call('/auth/login',{...first,newPassword:password});
  await call('/auth/login',first,401);
  const reset={...device,employeeId:draft.id};
  await call(invite,reset,429,owner);
  writeFileSync(clock,'2027-01-01T10:02:00.000Z');
  await call(invite,{...reset,employeeId:'other'},409,owner);
  const second=await call(invite,reset,201,owner);
  const old={identifier:device.phone,password};
  const session=await call('/auth/login',old);
  assert.equal(session.user.resetInvite,undefined);
  const replacement={identifier:device.phone,password:extract(second)};
  await call('/auth/login',{...replacement,newPassword:password+'new'});
  await call('/auth/me',undefined,401,session.accessToken);
  await call('/auth/login',old,401);
  await call('/auth/login',replacement,401);
  await call('/auth/login',{...old,password:password+'new'});
  const lastSms = code();
  const clerk=devices[1].accessToken;
  await call('/operations',undefined,403,clerk);
  for(const resource of ['/cashbook','/payroll','/shifts','/admin/backup','/users'])
    await call(resource,undefined,403,clerk);
  await call('/orders',undefined,403,clerk,'store-2');
  const backup=await call('/admin/backup');
  for(const u of backup.snapshot.users)for(const k of ['password','credential','sessions','invitation','resetInvite'])assert.equal(u[k],undefined);
  const kitchen=await call('/orders',{items,orderType:'TAKEAWAY'},201);
  const kpath='/orders/'+kitchen.id;
  await call(kpath+'/items',{items,expectedTotal:5},409,clerk);
  await call(kpath+'/kitchen',{},200,clerk);
  await call(kpath+'/cancel',{},403,clerk);
  await call(kpath+'/cancel',{ownerPassword:password},200,clerk);
  const sessionList=await call('/operations');
  assert.ok(sessionList.devices.some(d=>d.current));
  const remote=sessionList.devices.find(d=>!d.current);
  await call('/operations/revoke',{id:remote.id});
  assert.ok(!(await call('/operations')).devices.some(d=>d.id===remote.id));
  await call('/webhooks/sepay',{},401,'');
  writeFileSync(clock,'2027-01-01T10:02:00.001Z');
  const shift=await call('/shifts/open',{openingCash:500000},201);
  await call('/shifts/open',{openingCash:1},409);
  await call('/cashbook',{amount:30000,type:'EXPENSE'},201);
  const offline={clientId:'unique',subtotal:100000,total:100000,paid:100000,paymentMethod:'CASH',items:[{qty:1,price:100000}]};
  for(let i=0;i<2;i++)assert.deepEqual((await call('/sync/push',{orders:[offline]})).syncedOrders,['unique']);
  assert.deepEqual((await call('/sync/push',{orders:[{...offline,total:5}]})).conflicts,['unique']);
  const current=await call('/shifts/current');
  assert.equal(current.expectedCash,570000);
  const close='/shifts/'+shift.id+'/close';
  await call(close,{closingCash:560000,expectedCash:500000},409);
  assert.equal((await call(close,{closingCash:560000})).difference,-10000);
  await call(close,{closingCash:560000},409);
  const series=await call('/reports/sales-by-day');
  const total=(await sync()).money.todayRevenue;
  assert.ok(total>0);
  assert.equal(series.at(-1).revenue,total);
  assert.equal((await call('/operations')).sales,total);
  writeFileSync(clock,'2027-01-01T17:00:00.000Z');
  assert.equal((await sync()).money.todayRevenue,0);
  assert.equal((await call('/operations')).previous,total);
  assert.equal((await call('/reports/sales-by-day')).at(-2).revenue,total);
  writeFileSync(clock,'2027-01-01T10:02:00.000Z');
  t.diagnostic('Session permissions, shift reconciliation and offline de-duplication passed');
  const privateInvite = {...device,channel:'zalo'};
  await call(invite,{...privateInvite,delivery:'esms'},400,owner);
  await call(invite,privateInvite,403,devices[1].accessToken);
  const batch = await Promise.all(Array.from({length:10},(_,i)=>call(invite,
    {...privateInvite,phone:'090123456'+i,name:'Test '+i},201,owner)));
  for (const [i,row] of batch.entries()) {
    const {body,phone,until,name,channel} = row.draft;
    assert.equal(row.smsAccepted,false);
    assert.equal(channel,'zalo');
    assert.equal(name,'Test '+i);
    assert.equal(phone,'090123456'+i);
    assert.ok(body.includes(phone));
    assert.equal(until,Date.parse('2027-01-01T10:12:00.000Z'));
    const pass = body.match(/Mã tạm: (\d{8})/)[1];
    assert.ok(!body.split('https://')[1].includes(pass));
    if (i===9) writeFileSync(clock,'2027-01-01T10:12:01.000Z');
    const credentials = {identifier:phone,password:pass};
    if (i<9) {
      assert.deepEqual(await call('/auth/login',credentials),{requiresNewPassword:true});
      await call('/auth/login',{...credentials,newPassword:password});
    }
    await call('/auth/login',credentials,401);
  }
  assert.equal(code(),lastSms);
  t.diagnostic('Zalo: 10 individual drafts, no SMS, one-time activation and expiry passed');
  t.diagnostic('Device SMS: existing and new staff, old password retained until activation, single use and invalidation passed');
  t.diagnostic('Offer deletion, locked bills, payroll account access, leading zeros, stale QR rejection, single expense passed');
  t.diagnostic('Daily offer: permissions, stale prices, rounding, midnight, reopened tickets and store isolation passed');
});
