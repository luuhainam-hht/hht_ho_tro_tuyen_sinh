'use strict';
/** Kiểm thử không cần CSDL: phục vụ tệp tĩnh (nén gọn, mã phiên bản, cache) và giám sát sức khỏe + cảnh báo. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const request = require('supertest');

const { createStaticAssets } = require('../src/middleware/staticAssets');
const { createHealthMonitor } = require('../src/services/healthMonitor');

function makePublicDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hht-static-'));
  fs.mkdirSync(path.join(dir, 'css'));
  fs.mkdirSync(path.join(dir, 'js'));
  fs.writeFileSync(path.join(dir, 'css', 'app.css'), '/* chú thích */\nbody {\n  color : red ;\n}\n');
  fs.writeFileSync(path.join(dir, 'js', 'a.js'), 'function xinChao(ten) {\n  // chú thích\n  return "Xin chào " + ten;\n}\n');
  fs.writeFileSync(path.join(dir, 'index.html'), '<link rel="stylesheet" href="/css/app.css?v=cu"><script src="/js/a.js?v=20261205a"></script><script src="/js/khong-co.js?v=1"></script>');
  fs.writeFileSync(path.join(dir, 'dat-lich.html'), '<p>Đặt lịch</p>');
  return dir;
}

function appFor(dir, opts = {}) {
  const assets = createStaticAssets(dir, { logger: { warn() {} }, ...opts });
  const app = express();
  app.use(assets.middleware);
  app.use((_req, res) => res.status(404).send('404'));
  return { app, assets };
}

test('HTML: tự thay ?v= bằng mã băm nội dung, luôn no-cache; giữ nguyên tham chiếu tới file không tồn tại', async () => {
  const dir = makePublicDir();
  const { app, assets } = appFor(dir);
  const res = await request(app).get('/');
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-cache');
  const cssHash = assets.hashOf('/css/app.css');
  assert.match(cssHash, /^[a-f0-9]{12}$/);
  assert.ok(res.text.includes(`/css/app.css?v=${cssHash}`));
  assert.ok(res.text.includes(`/js/a.js?v=${assets.hashOf('/js/a.js')}`));
  assert.ok(res.text.includes('/js/khong-co.js?v=1'));
  // /dat-lich -> dat-lich.html (như extensions: ['html'])
  assert.equal((await request(app).get('/dat-lich')).text, '<p>Đặt lịch</p>');
});

test('CSS/JS: nén gọn; đúng mã băm -> cache 1 năm, sai/thiếu mã -> no-cache; ETag trả 304', async () => {
  const dir = makePublicDir();
  const { app, assets } = appFor(dir);
  const h = assets.hashOf('/css/app.css');
  const ok = await request(app).get(`/css/app.css?v=${h}`);
  assert.equal(ok.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.ok(!ok.text.includes('chú thích'));
  assert.match(ok.text, /body\s*\{\s*color:\s*red;?\s*\}/);
  assert.equal((await request(app).get('/css/app.css?v=cu')).headers['cache-control'], 'no-cache');
  assert.equal((await request(app).get('/css/app.css')).headers['cache-control'], 'no-cache');
  const js = await request(app).get('/js/a.js');
  assert.ok(js.text.includes('function xinChao(')); // tên hàm toàn cục giữ nguyên để file khác gọi được
  assert.ok(!js.text.includes('chú thích'));
  const again = await request(app).get('/css/app.css').set('If-None-Match', ok.headers.etag);
  assert.equal(again.status, 304);
});

test('Sửa file ở môi trường dev -> mã băm đổi ngay, trang HTML gọi bản mới', async () => {
  const dir = makePublicDir();
  const { app, assets } = appFor(dir);
  const before = assets.hashOf('/css/app.css');
  const f = path.join(dir, 'css', 'app.css');
  fs.writeFileSync(f, 'body{color:blue}');
  const t = new Date(Date.now() + 5000);
  fs.utimesSync(f, t, t);
  const after = assets.hashOf('/css/app.css');
  assert.notEqual(before, after);
  assert.ok((await request(app).get('/')).text.includes(`app.css?v=${after}`));
});

test('Chặn đọc file ngoài thư mục public và bỏ qua loại file khác', async () => {
  const dir = makePublicDir();
  fs.writeFileSync(path.join(path.dirname(dir), 'bi-mat.js'), 'secret');
  const { app } = appFor(dir);
  for (const p of ['/../bi-mat.js', '/%2e%2e/bi-mat.js', '/..%2fbi-mat.js', '/js/%00a.js']) {
    const res = await request(app).get(p);
    assert.notEqual(res.text, 'secret', p);
  }
  assert.equal((await request(app).get('/img/logo.png')).status, 404); // để express.static xử lý
  assert.equal((await request(app).get('/api/health')).status, 404);
});

// ---------------- Giám sát sức khỏe ----------------
function fakeDb(state) {
  return {
    async query(sql) {
      if (state.dbDown) throw new Error('connect ECONNREFUSED 10.0.0.5:5432');
      if (/FROM ai_calls/.test(sql)) return { rows: [{ ok_calls: (state.calls || 0) - (state.errors || 0), errors: state.errors || 0, raw_errors: state.errors || 0, last_error: state.lastError || null, gemini_exhausted: 0 }] };
      if (/FROM jobs/.test(sql)) return { rows: [{ failed24h: state.failed || 0, stuck: 0 }] };
      return { rows: [{ '?column?': 1 }] };
    },
  };
}

test('check(): bình thường / AI lỗi nhiều = warn / CSDL hỏng = down (không lộ chi tiết lỗi)', async () => {
  const state = {};
  const m = createHealthMonitor({ db: fakeDb(state), llm: { available: () => true }, logger: { warn() {} } });
  assert.equal((await m.check()).status, 'ok');
  Object.assign(state, { calls: 10, errors: 7, lastError: 'RATE_LIMIT' });
  const w = await m.check();
  assert.equal(w.status, 'warn');
  assert.match(w.problems[0], /AI lỗi 7\/10.*hết hạn mức/);
  Object.assign(state, { calls: 4, errors: 4 }); // quá ít lượt -> chưa kết luận
  assert.equal((await m.check()).status, 'ok');
  state.dbDown = true;
  const d = await m.check();
  assert.equal(d.status, 'down');
  assert.ok(!d.problems.join(' ').includes('10.0.0.5'));
});

test('alertTick(): gửi khi chuyển sang xấu, không gửi lặp, nhắc lại sau ALERT_REPEAT_MINUTES, báo khi hồi phục', async () => {
  const state = {};
  let clock = Date.parse('2026-12-06T08:00:00Z');
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
  const m = createHealthMonitor({
    db: fakeDb(state), llm: { available: () => false }, logger: { warn() {} }, fetchImpl, now: () => clock,
    env: { ALERT_WEBHOOK_URL: 'https://chat.example/hook', ALERT_TELEGRAM_BOT_TOKEN: 't', ALERT_TELEGRAM_CHAT_ID: '1', ALERT_REPEAT_MINUTES: 60, PUBLIC_BASE_URL: 'https://ts.hht' },
  });
  assert.deepEqual(m.channels(), ['webhook', 'telegram']);
  await m.alertTick();
  assert.equal(sent.length, 0);
  assert.equal(await m.alertTick(), null); // chưa đủ 5 phút -> không kiểm tra
  state.dbDown = true;
  clock += 5 * 60_000;
  assert.equal((await m.alertTick()).alerted, true);
  assert.equal(sent.length, 2);
  assert.match(sent[0].body.text, /SỰ CỐ – https:\/\/ts\.hht/);
  assert.equal(sent[1].url, 'https://api.telegram.org/bott/sendMessage');
  clock += 5 * 60_000;
  await m.alertTick();
  assert.equal(sent.length, 2); // vẫn hỏng nhưng chưa tới giờ nhắc lại
  clock += 60 * 60_000;
  await m.alertTick();
  assert.equal(sent.length, 4); // nhắc lại sau 60 phút
  state.dbDown = false;
  clock += 5 * 60_000;
  await m.alertTick();
  assert.equal(sent.length, 6);
  assert.match(sent[4].body.text, /bình thường trở lại/);
});
