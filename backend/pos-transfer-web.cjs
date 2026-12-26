'use strict';
// Separate short-lived service only. Never mounted in the POS server.
const http = require('node:http');
const {randomBytes} = require('node:crypto');
const {isDeepStrictEqual} = require('node:util');
const {Pool} = require('pg');
const {migrate,comparable} = require('./pos-storage.cjs');
const dbUrl = new URL(process.env.DATABASE_URL);
for (const key of ['sslmode','ssl','sslkey','sslcert','sslrootcert']) dbUrl.searchParams.delete(key);
const pool = new Pool({connectionString:dbUrl.href,ssl:{rejectUnauthorized:true},max:2,connectionTimeoutMillis:15000});
pool.on('error',()=>{});
const source = 'https://quan-thit-pos.onrender.com/api/v1';
const expires = Number(process.env.TRANSFER_UNTIL);
// Each tab owns its own single-use form. No shared browser cookie or URL token.
const forms=new Map();
const sessions=new Map();
let attempts=[], done=false;
const clearExpired=()=>{for(const [id,until] of forms) if(Date.now()>until)forms.delete(id); for(const [id,s] of sessions) if(Date.now()>s.until)sessions.delete(id)};
setInterval(clearExpired,30000).unref();
async function request(path,opts={}) {
  const response=await fetch(source+path,{...opts,redirect:'error',signal:AbortSignal.timeout(70000)});
  if(!response.ok) throw Error(response.status===401?'login':'source');
  return response.json();
}
async function read(token){
  const data=await request('/admin/backup',{headers:{Authorization:'Bearer '+token}});
  if(data.storageMode!=='local-file'||!data.snapshot) throw Error('source');
  return data.snapshot;
}
const form='<form method="post" action="/preview"><label>Email, số điện thoại hoặc admin<input name="identifier" autocomplete="username" required></label><label>Mật khẩu POS<input name="password" type="password" autocomplete="current-password" required></label><button>Xem số liệu trước khi chuyển</button></form>';
const closed='Trang chuyển đã đóng. Không có dữ liệu nào bị xóa.';
http.createServer(async(req,res)=>{
  const page=(body,status=200,id)=>{
    if(body.includes('<form ')) {
      if(!id){
        id=randomBytes(32).toString('hex');
        if(forms.size>=512)forms.delete(forms.keys().next().value);
        forms.set(id,Date.now()+1800000);
      }
      body=body.replace(/<form [^>]+>/,'$&<input type="hidden" name="csrf" value="'+id+'">');
    }
    res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"});
    res.end('<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Quán Thịt | Chuyển dữ liệu</title><style>body{font:17px/1.5 system-ui;background:#faf6f2;color:#332522;margin:0}main{max-width:430px;margin:6vh auto;padding:24px;background:white;border-radius:18px}b{color:#a51d1d}h1{font-size:25px}label{display:block;margin:16px 0}input:not([type=checkbox]),button{display:block;box-sizing:border-box;margin:6px 0;width:100%;font:inherit;border:1px solid #ddd;border-radius:10px;padding:12px}button{color:white;background:#a51d1d;font-weight:bold}small{color:#605451}</style><main><b>QUÁN THỊT POS</b><h1>Chuyển dữ liệu sang Neon</h1>'+body+'</main></html>');
  };
  try {
    if(req.url==='/health') return res.end('ok');
    if(req.url==='/ready'&&req.method==='GET'){
      await pool.query('SELECT 1 FROM quanthit_state LIMIT 1');
      return res.end('ready');
    }
    if(done||!(Date.now()<expires)) return page(closed,410);
    if(req.method==='GET'&&req.url==='/')return page('<p>Đăng nhập để đối chiếu dữ liệu từ quan-thit-pos.onrender.com. Trang tạm chỉ dùng mật khẩu để xác thực với máy chủ POS.</p>'+form+'<small>Phiên bản 3 · Không nhập mật khẩu Neon, Render hay GitHub.</small>');
    if(req.method!=='POST'||!['/preview','/transfer'].includes(req.url)||!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||'')) return page('Yêu cầu không hợp lệ.',403);
    let body='';
    req.setEncoding('utf8');
    for await(const chunk of req){body+=chunk;if(body.length>4096)return page('Yêu cầu quá dài.',413)}
    const fields=new URLSearchParams(body);
    const expected='https://quan-thit-chuyen-du-lieu.onrender.com';
    const origin=req.headers.origin;
    const sameOrigin=origin && origin!=='null' ? origin===expected :
      (req.headers.referer||'').startsWith(expected+'/') || req.headers['sec-fetch-site']==='same-origin';
    if(!sameOrigin||req.headers['sec-fetch-site']==='cross-site')
      return page('Mở trang trực tiếp trong Safari hoặc Chrome. <a href="/">Đăng nhập lại</a>',403);
    const formId=fields.get('csrf');
    if(req.url==='/preview'){
      if(!(forms.get(formId)>Date.now()))return page('Phiên đã hết hạn. <a href="/">Đăng nhập lại</a>',403);
      forms.delete(formId);
      attempts=attempts.filter(t=>Date.now()-t<60000);
      if(attempts.length>=6||sessions.size>=4)return page('Vui lòng thử lại sau vài phút.',429);
      attempts.push(Date.now());
      if((await pool.query("SELECT 1 FROM quanthit_state WHERE id='main'")).rowCount){done=true;return page(closed)}
      const {accessToken,user}=await request('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:fields.get('identifier')?.trim().toLowerCase()==='admin'?'admin@demo.vn':fields.get('identifier'),password:fields.get('password')})});
      if(!accessToken||user?.role!=='OWNER')throw Error('login');
      const snap=await read(accessToken);
      const id=randomBytes(32).toString('hex');
      sessions.set(id,{token:accessToken,snap,until:Date.now()+300000});
      return page('<p>Đơn hàng <b>'+snap.orders.length+'</b> · Món <b>'+snap.products.length+'</b> · Bàn <b>'+snap.tables.length+'</b> · Nhân viên <b>'+snap.users.length+'</b> · Thu chi <b>'+snap.cashbook.length+'</b></p><p>Nếu thiếu dữ liệu, dừng tại đây. Nếu đúng, ngừng ghi đơn trên mọi máy đến khi cập nhật xong.</p><form method="post" action="/transfer"><label><input type="checkbox" required name="confirm" value="yes"> Tôi đã kiểm tra số liệu và tạm dừng bán hàng.</label><button>Chuyển sang Neon miễn phí</button></form><small>Phiên có hiệu lực trong 5 phút. Không ghi đè bản cũ.</small>',200,id);
    }
    const s=sessions.get(formId);
    if(!s||s.until<Date.now()||fields.get('confirm')!=='yes')return page('Phiên hết hạn. <a href="/">Đăng nhập lại</a>',403);
    sessions.delete(formId);
    await migrate(pool,async()=>{
      const current=await read(s.token);
      if(!isDeepStrictEqual(comparable(current),comparable(s.snap)))throw Error('changed');
      return current;
    });
    done=true;sessions.clear();
    return page('<b>Đã chuyển và đối chiếu dữ liệu thành công.</b><p>Báo lại trong ChatGPT để hoàn tất cập nhật. Tiếp tục tạm dừng ghi đơn cho đến khi kiểm tra xong.</p>');
  }catch(e){
    console.warn('Transfer:', ['login','changed','source'].includes(e.message)?e.message:(/^[A-Z0-9_]{3,30}$/.test(e.code||'') ? e.code : 'unconfirmed'));
    return page((e.message==='login'?'Kiểm tra lại tài khoản chủ quán.':e.message==='changed'?'Nguồn đã thay đổi. Kiểm tra lại số liệu.':'Chưa xác nhận được kết quả. Giữ nguyên máy chủ cũ và kiểm tra lại.')+' <a href="/">Quay lại</a>',400);
  }
}).listen(Number(process.env.PORT||10000),'0.0.0.0');
