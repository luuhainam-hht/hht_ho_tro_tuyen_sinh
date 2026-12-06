'use strict';
/** Trang quản trị › Tình trạng hệ thống: chỉ Quản trị xem được; gửi tin thử cảnh báo; ghi nhật ký. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { createApp } = require('../src/server');
const { createHealthMonitor } = require('../src/services/healthMonitor');

let ctx; let admin; let office;
before(async () => {
  ctx = await createTestContext();
  await createStaff(ctx.db, 'quantri_ht', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts_ht', 'ADMISSION_OFFICE');
  admin = await ctx.login('quantri_ht');
  office = await ctx.login('phongts_ht');
});
after(() => ctx.close());

test('Quản trị xem được tình trạng; cán bộ không có quyền CONFIG bị từ chối', async () => {
  const r = await request(ctx.app).get('/api/admin/system/health').set(admin).expect(200);
  assert.equal(r.body.status, 'ok');
  assert.ok(r.body.checks.db.latencyMs >= 0);
  assert.deepEqual(r.body.channels, []);
  await request(ctx.app).get('/api/admin/system/health').set(office).expect(403);
});

test('Gửi tin thử: chưa cấu hình kênh thì báo rõ; có kênh thì gửi và ghi nhật ký', async () => {
  await request(ctx.app).post('/api/admin/system/health/test-alert').set(admin).send({}).expect(400);
  // Máy chủ thật đọc kênh từ biến môi trường (bất biến) -> dựng app thử với bộ giám sát có kênh Telegram giả.
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const healthMonitor = createHealthMonitor({ db: ctx.db, llm: ctx.c.llm, env: { ALERT_TELEGRAM_BOT_TOKEN: 't0k', ALERT_TELEGRAM_CHAT_ID: '42' }, fetchImpl, logger: { warn() {} } });
  const app2 = createApp({ ...ctx.c, healthMonitor });
  const r = await request(app2).post('/api/admin/system/health/test-alert').set(admin).send({}).expect(200);
  assert.deepEqual(r.body.results, [{ channel: 'telegram', ok: true, error: null }]);
  assert.equal(sent[0].url, 'https://api.telegram.org/bott0k/sendMessage');
  assert.equal(sent[0].body.chat_id, '42');
  assert.match(sent[0].body.text, /Thử cảnh báo/);
  const { rows } = await ctx.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'ALERT_TEST'");
  assert.equal(rows[0].n, 1);
});
