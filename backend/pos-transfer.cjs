'use strict';
const { Pool } = require('pg');
const { migrate, comparable } = require('./pos-storage.cjs');
const base = 'https://quan-thit-pos.onrender.com/api/v1';
async function get(path, options={}) {
  const r = await fetch(base+path,{...options,redirect:'error',signal:AbortSignal.timeout(60000)});
  if (!r.ok) throw Error('HTTP '+r.status);
  return r.json();
}
async function run() {
  const {DATABASE_URL,POS_OWNER,POS_PASSWORD} = process.env;
  if (!DATABASE_URL || !POS_OWNER || !POS_PASSWORD) throw Error('Thiếu biến môi trường');
  if ((await get('/health')).storageMode !== 'local-file') throw Error('Nguồn không ở chế độ tệp cục bộ');
  const {accessToken,user} = await get('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:POS_OWNER,password:POS_PASSWORD})});
  if (!accessToken || user?.role !== 'OWNER') throw Error('Cần quyền chủ quán');
  const read = async () => (await get('/admin/backup',{headers:{Authorization:'Bearer '+accessToken}})).snapshot;
  const preview = await read();
  console.log('Cửa hàng:',preview.stores.map(s=>s.name),'Đơn:',preview.orders.length,'Món:',preview.products.length,'Nhân viên:',preview.users.length);
  if (!process.argv.includes('--transfer')) return console.log('Chỉ xem. Nếu số liệu đúng, chạy thêm --transfer.');
  const u = new URL(DATABASE_URL);
  for (const k of ['sslmode','sslcert','sslkey','sslrootcert','ssl']) u.searchParams.delete(k);
  const pool = new Pool({connectionString:u.href,ssl:{rejectUnauthorized:true},connectionTimeoutMillis:15000});
  try {
    const assert = require('node:assert/strict');
    await migrate(pool,async()=>{const current=await read();assert.deepStrictEqual(comparable(current),comparable(preview),'Nguồn thay đổi');return current});
    console.log('Đã chuyển và đối chiếu toàn bộ dữ liệu.');
  } finally { await pool.end(); }
}
run().catch(e=>{console.error('Dừng chuyển:',e.code==='ERR_ASSERTION'?'Dữ liệu khác nhau, thiếu hoặc đích đã có dữ liệu.':e.code || e.message);process.exitCode=1});
