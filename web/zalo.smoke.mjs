// Run against the built Vite preview with dummy sessions, no traffic to Zalo or the live POS.
import {chromium} from 'playwright-core';
import {preview} from 'vite';
import assert from 'node:assert/strict';

const server = await preview({preview:{host:'127.0.0.1',port:4187,strictPort:true}});
const browser = await chromium.launch({channel:'chrome',headless:true});
const owner = {id:'owner',name:'Test',role:'OWNER'};
const staff = {id:'employee',name:'Nguyễn Thị Minh Anh',role:'CASHIER',phone:'0900000000',active:true};
const origin='http://127.0.0.1:4187';
try {
  for (const width of [320,390,1440]) {
    const ctx=await browser.newContext({viewport:{width,height:760},serviceWorkers:'block',permissions:['clipboard-write','clipboard-read']});
    const page=await ctx.newPage();
    page.setDefaultTimeout(7000);
    let request;
    await page.addInitScript(user=>localStorage.setItem('quanthit-auth',JSON.stringify({
      version:0,state:{user,accessToken:'mock',refreshToken:'mock',storeId:'store-1',stores:[],standaloneMode:false}
    })),owner);
    await page.route('**/*',async r=>{
      const url = new URL(r.request().url());
      if (url.origin!==origin) return r.abort();
      if (!url.pathname.includes('/api/')) return r.continue();
      const path=url.pathname.split('/').pop();
      if(path==='staff-invitations'){
        request=r.request().postDataJSON();
        return r.fulfill({status:201,json:{...staff,draft:{...staff,body:'Test private invitation',channel:'zalo',until:Date.now()+600000}}});
      }
      return r.fulfill({json:path==='me'?{user:owner}:path==='users'?{data:[staff]}:{data:[]}});
    });
    await page.goto(origin+'/users');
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
    console.log('Zalo draft check passed at width',width);
    await ctx.close();
  }
}finally{
  await browser.close();
  server.httpServer.close();
}
