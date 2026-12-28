// Run against the built Vite preview with dummy sessions, no traffic to Zalo or the live POS.
import {chromium,webkit} from 'playwright-core';
import {preview} from 'vite';
import assert from 'node:assert/strict';

const server = await preview({preview:{host:'127.0.0.1',port:4187,strictPort:true}});
const ios = process.env.ENGINE==='webkit';
const browser = ios ? await webkit.launch() : await chromium.launch({channel:'chrome',headless:true});
const owner = {id:'owner',name:'Test',role:'OWNER'};
const staff = {id:'employee',name:'Nguyễn Thị Minh Anh',role:'CASHIER',phone:'0900000000',active:true};
const origin='http://127.0.0.1:4187';
try {
  const rounds=Number(process.env.ROUNDS||1);
  for(let round=0;round<rounds;round++){
    const width=(ios?[320,375,390,414,430]:[320,390,1440,768,1280])[round%5];
    const ctx=await browser.newContext({viewport:{width,height:760},serviceWorkers:'block',isMobile:ios,hasTouch:ios,permissions:ios?[]:['clipboard-write','clipboard-read']});
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    let request;
    let ack=false;
    const pending=()=>page.evaluate(()=>new Promise((resolve,reject)=>{
      const db=indexedDB.open('quanthit-offline',1);
      db.onupgradeneeded=()=>{db.result.createObjectStore('orders',{keyPath:'clientId'});db.result.createObjectStore('cache');};
      db.onerror=()=>reject(db.error);
      db.onsuccess=()=>{
        const tx=db.result.transaction('orders','readonly'),all=tx.objectStore('orders').getAllKeys();
        tx.oncomplete=()=>{db.result.close();resolve(all.result)};
      };
    }));
    await page.addInitScript(user=>localStorage.setItem('quanthit-auth',JSON.stringify({
      version:0,state:{user,accessToken:'mock',refreshToken:'mock',storeId:'store-1',stores:[],standaloneMode:false}
    })),owner);
    await page.route('**/*',async r=>{
      const url = new URL(r.request().url());
      if (url.origin!==origin) return r.abort();
      if (!url.pathname.includes('/api/')) return r.continue();
      const path=url.pathname.split('/').pop();
      if(path==='push')return r.fulfill({json:{syncedOrders:ack?['pending']:[],syncedCustomers:[]}});
      if(path==='staff-invitations'){
        request=r.request().postDataJSON();
        return r.fulfill({status:201,json:{...staff,draft:{...staff,body:'Test private invitation',channel:'zalo',until:Date.now()+600000}}});
      }
      return r.fulfill({json:path==='me'?{user:owner}:path==='users'?{data:[staff]}:{data:[]}});
    });
    if(ios) await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>window.testCopy=text,readText:async()=>window.testCopy
    }}));
    await page.goto(origin+'/users');
    if(width<768){
      const nav=page.locator('nav[aria-label="Điều hướng chính"]');
      await nav.waitFor();
      const buttons=nav.locator('a,button');
      assert.equal(await buttons.count(),5);
      assert.ok(await buttons.evaluateAll(items=>items.every(el=>el.offsetHeight>=48 && el.offsetWidth>=44 &&
        el.querySelector('span.truncate').scrollWidth<=el.querySelector('span.truncate').clientWidth+1)));
    }
    await page.getByText('Mời qua Zalo',{exact:true}).click();
    await page.getByPlaceholder('Xác nhận tạo lời mời').fill('mock');
    await page.getByText('Tạo lời mời',{exact:true}).click();
    await page.getByText('1. Sao chép lời mời',{exact:true}).click();
    assert.equal(request.channel,'zalo');
    assert.equal(request.delivery,'device');
    assert.equal(request.employeeId,staff.id);
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Test private invitation');
    assert.equal(await page.getByText('2. Mở Zalo').getAttribute('href'),'https://zalo.me/'+staff.phone);
    assert.ok(await page.locator('.pos-sheet').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    if(!ios){
      await pending();
      await ctx.setOffline(true);
      await page.evaluate(()=>new Promise((resolve,reject)=>{
        const db=indexedDB.open('quanthit-offline',1);
        db.onerror=()=>reject(db.error);
        db.onsuccess=()=>{
          const tx=db.result.transaction('orders','readwrite');
          tx.objectStore('orders').put({clientId:'pending'});
          tx.oncomplete=()=>{db.result.close();resolve()};
        };
      }));
      assert.deepEqual(await pending(),['pending']);
      const retried=page.waitForResponse(r=>r.url().endsWith('/sync/push'));
      await ctx.setOffline(false);
      await retried;
      assert.deepEqual(await pending(),['pending']);
      ack=true;
      await Promise.all([page.waitForResponse(r=>r.url().endsWith('/sync/push')),page.reload()]);
      for(let i=0;i<30 && (await pending()).length;i++)await page.waitForTimeout(50);
      assert.deepEqual(await pending(),[]);
    }
    console.log('PASS',ios?'WebKit':'Chrome',round+1,width);
    await ctx.close();
  }
}finally{
  await browser.close();
  server.httpServer.close();
}
