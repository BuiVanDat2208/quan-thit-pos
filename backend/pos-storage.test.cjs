const test=require('node:test'),assert=require('node:assert/strict');
const {storage,migrate}=require('./pos-storage.cjs');
const sample=()=>({users:[{role:'OWNER'}],stores:[{id:1}],products:[{price:75000}],orders:[{id:5}],categories:[],tables:[],cashbook:[{amount:5000}]});
function mock(payload) {
  let revision=0, staged;
  const backups=new Map();
  return {backups,connect(){return this},release(){},async query(q,p){
    if(q.startsWith('SELECT'))return {rows:payload?[{payload:structuredClone(payload),revision}]:[]};
    if(q.startsWith('INSERT') && p[0].startsWith('before:')){
      if(revision===p[1] && !backups.has(p[0])) backups.set(p[0],structuredClone(payload));
      return;
    }
    if(q.startsWith('INSERT')){
      if(payload)return {rowCount:0};
      staged=JSON.parse(p[0]);return {rows:[{payload:staged}],rowCount:1};
    }
    if(q==='COMMIT')payload=staged;
    if(q==='ROLLBACK')staged=null;
    if(q.startsWith('UPDATE')){
      if(revision!==p[1])return {rowCount:0};
      payload=JSON.parse(p[0]);return {rowCount:1,rows:[{revision:++revision}]};
    }
  }};
}
test('chuyển một lần và nâng cấp hai lần',async()=>{
 const db=mock();await migrate(db,async()=>sample());
 await assert.rejects(migrate(db,async()=>sample()));
 let data;const a=storage(db,()=>data);data=await a.load();assert.deepEqual(data,sample());
 data.orders.push({id:6});a.save();data.products[0].price=80000;a.save();await a.drain();
 assert.deepEqual(await storage(db).load(),data);
});
test('nguồn thay đổi thì hủy',async()=>{
 let i=0;const db=mock();await assert.rejects(migrate(db,async()=>({...sample(),i:i++})));
 await assert.rejects(storage(db).load());
});
test('từ chối bản hỏng và mất kết nối',async()=>{
 await assert.rejects(storage(mock({})).load());
 await assert.rejects(storage({query:async()=>{throw Error()}}).load());
});
test('bản cũ không ghi đè bản mới',async()=>{
 const db=mock(sample()),a=storage(db,()=>({...sample(),orders:[{id:8}]})),b=storage(db,()=>({...sample(),orders:[]}));
 await a.load();await b.load();await b.save();assert.equal(await a.save(),false);
 assert.deepEqual((await storage(db).load()).orders,[]);
});
test('API chỉ trả thành công sau khi ghi',async()=>{
 const db=mock(sample()),s=storage(db,()=>({...sample(),orders:[{id:9}]}));await s.load();
 await new Promise(resolve=>{const res={statusCode:200,json:resolve};s.guard({method:'POST'},res,()=>res.json({ok:true}))});
 assert.equal((await storage(db).load()).orders[0].id,9);
});
test('backup timestamps vary while business data stays identical',async()=>{
 const db=mock();let i=0;
 await migrate(db,async()=>({...sample(),_savedAt:String(i++)}));
 assert.deepEqual(await storage(db).load(),{...sample(),_savedAt:'0'});
});
test('API rejects an uncommitted sale and subsequent writes',async()=>{
 const db=mock(sample()),s=storage(db,()=>({...sample(),orders:[{id:8}]}));await s.load();
 db.query=async()=>{throw Error('outage')};
 for(let i=0;i<2;i++){
   const status=await new Promise(resolve=>{
     const res={statusCode:200,json(){resolve(200)},status(n){this.statusCode=n;return this},send(){resolve(this.statusCode)}};
     s.guard({method:'POST'},res,()=>res.json({ok:true}));
   });
   assert.equal(status,503);
 }
});
test('real POS serializer and hydration preserve custom menu, removed items, orders and counters', async()=>{
 const fs=require('node:fs');
 const src=fs.readFileSync(require.resolve('./demo-server.js'),'utf8');
 const start=src.indexOf('const nowIso ='), end=src.indexOf('function loadDbFromDisk()');
 assert(start>=0 && end>start);
 const boot=()=>require('node:vm').runInNewContext(src.slice(start,end)+';({db,serializeDbState,hydrateDbState})',{process:{env:{}},crypto:require('node:crypto')});
 const old=boot(),pool=mock();
 old.db.products=[{id:'custom',price:23000}];
 old.db.orders=[{id:'old',total:23000}];
 const read=async()=>JSON.parse(JSON.stringify(old.serializeDbState()));
 await migrate(pool,read);
 const updated=boot(),store=storage(pool,updated.serializeDbState);
 updated.hydrateDbState(await store.load());
 assert.deepEqual(updated.db.products,old.db.products);
 assert.deepEqual(updated.db.orders,old.db.orders);
 updated.db.orders.push({id:'new',total:10});
 assert(await store.save());
 const next=boot();next.hydrateDbState(await storage(pool).load());
 assert.equal(next.db.orders.length,2);
 assert.equal(next.db.products.length,1);
 assert.equal(next.serializeDbState()._seq.orderSeq,1003);
});

test('release snapshot survives a restart of the same release',async t=>{
  const old=process.env.RENDER_GIT_COMMIT;
  t.after(()=>{if(old===undefined) delete process.env.RENDER_GIT_COMMIT; else process.env.RENDER_GIT_COMMIT=old;});
  process.env.RENDER_GIT_COMMIT='release-A';
  const db=mock(sample()), next=sample();
  next.orders.push({id:6});
  const service=storage(db,()=>next);
  await service.load();
  assert(await service.save());
  assert.deepEqual(await storage(db).load(),next);
  assert.deepEqual(db.backups.get('before:release-A'),sample());
  process.env.RENDER_GIT_COMMIT='release-B';
  await storage(db).load();
  assert.deepEqual(db.backups.get('before:release-B'),next);
  await assert.rejects(storage(mock({...sample(),customers:{}})).load());
});

test('JSON startup preserves data, refuses corruption or missing main file',t=>{
  const fs=require('node:fs'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pos-upgrade-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const DATA_FILE=path.join(dir,'store.json');
  const src=fs.readFileSync(require.resolve('./demo-server.js'),'utf8');
  const boot=()=>require('node:vm').runInNewContext(
    src.slice(src.indexOf('const nowIso ='),src.indexOf('let saveDbTimer'))+
    ';loadDbFromDisk();JSON.stringify(serializeDbState())',
    {fs,DATA_FILE,process:{pid:process.pid,env:{}},crypto:require('node:crypto')});
  const old=JSON.stringify(sample());
  fs.writeFileSync(DATA_FILE,old);
  for(let n=0;n<2;n++){
    const data=JSON.parse(boot());
    assert.deepEqual(data.orders,sample().orders);
    assert.deepEqual(data.products,sample().products);
    assert.deepEqual(data.cashbook,sample().cashbook);
  }
  for(const bad of ['', '{', '{}', JSON.stringify({...sample(),cashbook:null})]){
    fs.writeFileSync(DATA_FILE,bad);
    assert.throws(boot);
    assert.equal(fs.readFileSync(DATA_FILE,'utf8'),bad);
    assert.equal(fs.readFileSync(DATA_FILE+'.before-upgrade','utf8'),old);
  }
  fs.unlinkSync(DATA_FILE);
  assert.throws(boot);
});

test('20 cold loads and 10 independent restores keep orders, audit and totals intact', async()=>{
  const src=require('node:fs').readFileSync(require.resolve('./demo-server.js'),'utf8');
  const boot=()=>require('node:vm').runInNewContext(src.slice(src.indexOf('const nowIso ='),src.indexOf('function loadDbFromDisk()'))+
    ';({db,serializeDbState,hydrateDbState})',{process:{env:{}},crypto:require('node:crypto')});
  const seed=boot();
  seed.db.orders=[{id:'paid',status:'PAID',total:267000,paid:267000,payments:[{amount:267000}]}];
  seed.db.audit=[{action:'paid',ref:'paid'}];
  const pool=mock(JSON.parse(JSON.stringify(seed.serializeDbState())));
  for(let n=0;n<20;n++){
    const instance=boot(),writer=storage(pool,instance.serializeDbState);
    const snapshot=await writer.load();
    instance.hydrateDbState(snapshot);
    assert.equal(instance.db.audit.length,n+1);
    instance.db.audit.unshift({action:'restart',ref:n});
    assert.equal(await writer.save(),true);
    if(n%2===0){
      const backup=await storage(pool).load();
      const copy=mock();
      await migrate(copy,async()=>structuredClone(backup));
      const restored=boot();
      restored.hydrateDbState(await storage(copy).load());
      assert.deepEqual(restored.db.orders,backup.orders);
      assert.equal(restored.db.orders[0].payments[0].amount,267000);
      assert.equal(restored.db.audit.length,n+2);
    }
  }
});
