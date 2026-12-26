'use strict';
const assert = require('node:assert/strict');

// The backup endpoint generates _savedAt for each request.
function comparable(data) {
  const { _savedAt, ...businessData } = data;
  return businessData;
}

function validate(data) {
  for (const key of ['orders','users','products','stores','tables','categories']) {
    assert(Array.isArray(data?.[key]), 'Bản lưu thiếu ' + key);
  }
  for (const key of ['areas','bankAccounts','inventory','purchaseOrders','suppliers','customers',
      'promotions','shifts','debts','cashbook','payrolls','einvoices','kitchenTickets','notifications']) {
    if (Object.hasOwn(data, key)) assert(Array.isArray(data[key]), 'Bản lưu lỗi tại ' + key);
  }
  assert(data.users.some(u => u.role === 'OWNER' && u.active !== false), 'Thiếu tài khoản chủ quán');
  assert(data.stores.length > 0, 'Thiếu cửa hàng');
}

async function schema(pool) {
  await pool.query("CREATE TABLE IF NOT EXISTS quanthit_state (id TEXT PRIMARY KEY, payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), revision BIGINT NOT NULL DEFAULT 0)");
  await pool.query("ALTER TABLE quanthit_state ADD COLUMN IF NOT EXISTS revision BIGINT NOT NULL DEFAULT 0");
}

async function migrate(pool, read) {
  const a = await read();
  validate(a);
  await schema(pool);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const result = await c.query("INSERT INTO quanthit_state(id,payload) VALUES ('main',$1::jsonb) ON CONFLICT(id) DO NOTHING RETURNING payload", [JSON.stringify(a)]);
    assert(result.rowCount === 1, 'Đích đã có dữ liệu. Không ghi đè.');
    assert.deepStrictEqual(result.rows[0].payload,a);
    assert.deepStrictEqual(comparable(await read()),comparable(a),'Dữ liệu nguồn đã đổi. Tạm ngừng bán hàng rồi thử lại.');
    await c.query('COMMIT');
  } catch(e) {
    await c.query('ROLLBACK');
    throw e;
  } finally { c.release(); }
}

function storage(pool, serialize) {
  let lastSaved, revision, failed = false, tail = Promise.resolve();
  async function load() {
    await schema(pool);
    const {rows:[row]} = await pool.query("SELECT payload,revision FROM quanthit_state WHERE id='main'");
    assert(row, 'Chưa chuyển dữ liệu cũ sang PostgreSQL. Dừng khởi động.');
    validate(row.payload);
    // Keep a validated pre-release copy, once per Render commit. Never restore
    // automatically: the previous instance can still be completing a sale.
    const release = process.env.RENDER_GIT_COMMIT;
    if (release) {
      await pool.query(`INSERT INTO quanthit_state(id,payload,revision)
        SELECT $1,payload,revision FROM quanthit_state WHERE id='main' AND revision=$2
        ON CONFLICT (id) DO NOTHING`, ['before:' + release, row.revision]);
      const check = await pool.query("SELECT revision FROM quanthit_state WHERE id='main'");
      assert.equal(check.rows[0]?.revision, row.revision, 'Dữ liệu thay đổi trong lúc nâng cấp');
    }
    revision = row.revision;
    lastSaved = JSON.stringify(comparable(row.payload));
    return row.payload;
  }
  function save() {
    tail = tail.then(async () => {
      if (failed) return false;
      try {
        const data = serialize();
        validate(data);
        const encoded = JSON.stringify(comparable(data));
        if (encoded === lastSaved) return true;
        const r = await pool.query("UPDATE quanthit_state SET payload=$1::jsonb, updated_at=NOW(), revision=revision+1 WHERE id='main' AND revision=$2 RETURNING revision", [JSON.stringify(data), revision]);
        assert(r.rowCount === 1, 'Phiên dữ liệu đã thay đổi');
        lastSaved = encoded;
        revision = r.rows[0].revision;
        return true;
      } catch(e) {
        failed = true;
        console.error('POS: dừng ghi, kiểm tra PostgreSQL và khởi động lại.', e.code || 'conflict');
        return false;
      }
    });
    return tail;
  }
  function guard(req,res,next) {
    const unavailable = () => res.status(503).send('Không xác nhận được dữ liệu. Kiểm tra lại đơn trước khi thử lại.');
    if (failed) return unavailable();
    if (!['GET','HEAD','OPTIONS'].includes(req.method)) {
      const json = res.json.bind(res);
      res.json = function(body) {
        if (res.statusCode >= 400) return json(body);
        const snapshot = JSON.stringify(body);
        save().then(ok => {
          if (res.destroyed || res.headersSent) return;
          if (ok) json(snapshot === undefined ? undefined : JSON.parse(snapshot));
          else unavailable();
        });
        return res;
      };
    }
    next();
  }
  return {load,save,guard,drain:()=>tail};
}
module.exports = {storage,migrate,comparable};
