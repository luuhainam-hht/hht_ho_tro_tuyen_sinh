'use strict';
/** Gửi mã OTP qua Zalo (tin mẫu ZNS/ZBS): làm mới mã truy cập an toàn, lưu mã hóa, thử lại khi token hỏng, dự phòng SMS. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { createZaloZns, toZaloPhone } = require('../src/services/zaloZns');
const { createOtpService } = require('../src/services/otpService');

let ctx;
const sys = { actorId: null, ip: null };
const ENV = { ZALO_APP_ID: '123', ZALO_APP_SECRET: 'bimat-ung-dung', ZALO_REFRESH_TOKEN: 'refresh-0', SECRET_ENCRYPTION_KEY: 'khoa-test-ma-hoa' };

/** Máy chủ Zalo giả: đếm số lần làm mới, mỗi refresh token chỉ dùng được 1 lần (như Zalo thật). */
function fakeZalo({ sendError = 0 } = {}) {
  const st = { refreshes: 0, sends: [], used: new Set(), valid: 'refresh-0', access: null, failRefresh: false, sendErrors: [] };
  const fetchImpl = async (url, opts) => {
    await new Promise((r) => setTimeout(r, 5));
    if (url.includes('oauth.zaloapp.com')) {
      const p = new URLSearchParams(String(opts.body));
      assert.equal(opts.headers.secret_key, 'bimat-ung-dung');
      assert.equal(p.get('app_id'), '123');
      const rt = p.get('refresh_token');
      if (st.failRefresh || st.used.has(rt) || rt !== st.valid) return { ok: true, json: async () => ({ error: -14020, error_description: 'Invalid refresh token' }) };
      st.used.add(rt);
      st.refreshes += 1;
      st.valid = `refresh-${st.refreshes}`;
      st.access = `access-${st.refreshes}`;
      return { ok: true, json: async () => ({ access_token: st.access, refresh_token: st.valid, expires_in: '90000' }) };
    }
    const body = JSON.parse(opts.body);
    st.sends.push({ token: opts.headers.access_token, body });
    const forced = st.sendErrors.shift();
    if (forced !== undefined) return { ok: true, json: async () => ({ error: forced, message: 'lỗi giả' }) };
    if (opts.headers.access_token !== st.access) return { ok: true, json: async () => ({ error: -216, message: 'Access token is invalid' }) };
    return { ok: true, json: async () => ({ error: sendError, message: 'Success', data: { msg_id: `m${st.sends.length}`, quota: { remainingQuota: '499' } } }) };
  };
  return { st, fetchImpl };
}

before(async () => {
  ctx = await createTestContext();
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await ctx.c.configService.update('ZALO_ZNS_TEMPLATE_ID', '355330', sys);
  await ctx.c.configService.update('ZALO_ZNS_EXTRA_DATA', '{"minutes":"{minutes}"}', sys);
});
after(() => ctx.close());

test('Số điện thoại đổi sang định dạng Zalo 84…', () => {
  assert.equal(toZaloPhone('0987654321'), '84987654321');
  assert.equal(toZaloPhone('+84 987 654 321'), '84987654321');
  assert.equal(toZaloPhone('12345'), null);
});

test('Gửi mã: lần đầu đổi refresh token lấy access token, lưu MÃ HÓA; lần sau dùng lại; đúng định dạng tin mẫu', async () => {
  await ctx.db.query('DELETE FROM integration_tokens');
  const z = fakeZalo();
  const zalo = createZaloZns({ db: ctx.db, env: ENV, configService: ctx.c.configService, fetchImpl: z.fetchImpl, logger: { warn() {} } });
  assert.equal((await zalo.status()).ready, true);
  const r = await zalo.sendOtp('0987654321', '123456', { minutes: 5 });
  assert.equal(r.msgId, 'm1');
  assert.equal(z.st.refreshes, 1);
  assert.deepEqual(z.st.sends[0].body.template_data, { minutes: '5', otp: '123456' });
  assert.equal(z.st.sends[0].body.phone, '84987654321');
  assert.equal(z.st.sends[0].body.template_id, '355330');
  assert.ok(z.st.sends[0].body.tracking_id);
  const { rows } = await ctx.db.query('SELECT value_enc FROM integration_tokens');
  assert.match(rows[0].value_enc, /^v1:/);
  assert.doesNotMatch(rows[0].value_enc, /access-1|refresh-1/, 'không lưu mã dạng thô');
  await zalo.sendOtp('0987654321', '654321');
  assert.equal(z.st.refreshes, 1, 'access token còn hạn: không làm mới');
});

test('Nhiều máy chủ cùng làm mới lúc token hết hạn: chỉ đổi refresh token ĐÚNG 1 lần (không "đốt" mất mã)', async () => {
  await ctx.db.query('DELETE FROM integration_tokens');
  const z = fakeZalo();
  const mk = () => createZaloZns({ db: ctx.db, env: ENV, configService: ctx.c.configService, fetchImpl: z.fetchImpl, logger: { warn() {} } });
  await mk().accessToken();
  await ctx.db.query("UPDATE integration_tokens SET expires_at = now() - interval '1 minute'");
  const tokens = await Promise.all(Array.from({ length: 6 }, () => mk().accessToken()));
  assert.equal(z.st.refreshes, 2);
  assert.equal(new Set(tokens).size, 1);
});

test('Zalo báo access token hỏng -> tự làm mới rồi gửi lại 1 lần; lỗi mẫu tin -> báo rõ + cảnh báo', async () => {
  await ctx.db.query('DELETE FROM integration_tokens');
  const z = fakeZalo();
  const alerts = [];
  const zalo = createZaloZns({ db: ctx.db, env: ENV, configService: ctx.c.configService, fetchImpl: z.fetchImpl, logger: { warn() {} }, onAlert: (t) => alerts.push(t) });
  await zalo.accessToken();
  z.st.sendErrors.push(-216);
  await zalo.sendOtp('0912000111', '111111');
  assert.equal(z.st.refreshes, 2, 'làm mới khi bị báo token hỏng');
  z.st.sendErrors.push(-224);
  await assert.rejects(zalo.sendOtp('0912000111', '222222'), /mẫu tin chưa được Zalo duyệt/);
  assert.match(alerts[0], /Gửi mã OTP qua Zalo lỗi/);
});

test('Refresh token hết hạn/thu hồi -> ghi lỗi, cảnh báo Telegram; Quản trị dán mã mới là chạy lại', async () => {
  await ctx.db.query('DELETE FROM integration_tokens');
  const z = fakeZalo();
  const alerts = [];
  const zalo = createZaloZns({ db: ctx.db, env: ENV, configService: ctx.c.configService, fetchImpl: z.fetchImpl, logger: { warn() {} }, onAlert: (t) => alerts.push(t) });
  z.st.failRefresh = true;
  await assert.rejects(zalo.sendOtp('0912000111', '333333'), /Invalid refresh token/);
  assert.match(alerts[0], /Không làm mới được mã truy cập Zalo OA/);
  assert.match((await zalo.status()).lastError, /Invalid refresh token/);
  z.st.failRefresh = false;
  z.st.valid = 'ma-moi-tu-api-explorer';
  const st = await zalo.setRefreshToken('ma-moi-tu-api-explorer');
  assert.equal(st.hasToken, true);
  assert.equal(st.lastError, null);
  await zalo.sendOtp('0912000111', '444444');
});

test('Lượt định kỳ làm mới trước khi hết hạn (refresh token luôn được gia hạn)', async () => {
  await ctx.db.query('DELETE FROM integration_tokens');
  const z = fakeZalo();
  const zalo = createZaloZns({ db: ctx.db, env: ENV, configService: ctx.c.configService, fetchImpl: z.fetchImpl, logger: { warn() {} } });
  await zalo.keepAlive();
  assert.equal(z.st.refreshes, 1);
  assert.equal(await zalo.keepAlive(), null, 'còn hạn dài: không làm gì');
  await ctx.db.query("UPDATE integration_tokens SET expires_at = now() + interval '30 minutes'");
  await zalo.keepAlive();
  assert.equal(z.st.refreshes, 2);
});

test('OTP đặt lịch: ZALO gửi qua Zalo (không lộ mã); ZALO_SMS: Zalo lỗi thì gửi SMS; ZALO lỗi thì báo rõ', async () => {
  const smsCalls = [];
  const smsFetch = async (url) => { smsCalls.push(url); return { ok: true }; };
  let zaloFails = false;
  const sentZalo = [];
  const zalo = { sendOtp: async (phone, code) => { if (zaloFails) throw new Error('-118 chưa dùng Zalo'); sentZalo.push({ phone, code }); return { msgId: 'x' }; } };
  const otp = createOtpService({ db: ctx.db, configService: ctx.c.configService, logger: { warn() {} }, fetchImpl: smsFetch, zalo });
  await ctx.c.configService.update('OTP_RESEND_SECONDS', '15', sys);
  await ctx.c.configService.update('OTP_MODE', 'ZALO', sys);
  const a = await otp.send('0901000001');
  assert.equal(a.channel, 'ZALO');
  assert.equal(a.demoCode, undefined);
  assert.equal(sentZalo[0].phone, '0901000001');
  const v = await otp.verify('0901000001', sentZalo[0].code);
  assert.equal(v.verified, true);

  zaloFails = true;
  await assert.rejects(otp.send('0901000002'), /Không gửi được mã qua Zalo/);
  await ctx.c.configService.update('SMS_GATEWAY_URL', 'https://sms.example.vn/send?to={phone}&msg={message}', sys);
  await ctx.c.configService.update('OTP_MODE', 'ZALO_SMS', sys);
  const b = await otp.send('0901000003');
  assert.equal(b.channel, 'SMS');
  assert.match(smsCalls[0], /to=0901000003/);
  await assert.rejects(ctx.c.configService.update('OTP_MODE', 'EMAIL', sys), /DEMO, SMS, ZALO hoặc ZALO_SMS/);
  await assert.rejects(ctx.c.configService.update('ZALO_ZNS_EXTRA_DATA', '[1,2]', sys), /đối tượng JSON/);
});

test('Trang quản trị: xem trạng thái Zalo; chưa có ZALO_APP_ID thì không lưu mã; chỉ Quản trị', async () => {
  const H = await ctx.login('quantri');
  const st = await request(ctx.app).get('/api/admin/system/zalo').set(H).expect(200);
  assert.equal(st.body.appConfigured, false);
  assert.equal(st.body.templateId, '355330');
  await request(ctx.app).put('/api/admin/system/zalo/refresh-token').set(H).send({ refreshToken: 'abc' }).expect(400);
  await createStaff(ctx.db, 'tuvan', 'ADVISOR');
  await request(ctx.app).get('/api/admin/system/zalo').set(await ctx.login('tuvan')).expect(403);
});

// ---------- Nhắc lịch hẹn hôm trước ----------
const { createAppointmentReminder } = require('../src/services/submission/appointmentReminder');
const { vnToday, addDays } = require('../src/utils/time');

async function makeAppointment(n, { date, phone = `09120000${String(n).padStart(2, '0')}`, status = 'BOOKED' } = {}) {
  const { rows: [slot] } = await ctx.db.query(
    `INSERT INTO appointment_slots (slot_date, start_time, end_time, capacity) VALUES (?, ?, ?, 10)
     ON CONFLICT (slot_date, start_time) DO UPDATE SET capacity = 10 RETURNING id`, [date, '08:00', '09:00'],
  );
  const c = `HS-${String(1000 + n).slice(-4)}-RMND`;
  await ctx.db.query(
    `INSERT INTO appointments (id, code, slot_id, audience, status, contact_name, contact_phone, consent, checked_in_at, cancelled_at)
     VALUES (gen_random_uuid(), ?, ?, 'CHINH_QUY', ?, 'Thí sinh', ?, true, ?, ?)`,
    [c, slot.id, status, phone, status === 'CHECKED_IN' ? new Date() : null, status === 'CANCELLED' ? new Date() : null],
  );
  return c;
}

test('Nhắc lịch: đúng giờ mới gửi; chỉ lịch BOOKED ngày mai; mỗi lịch 1 lần dù nhiều máy chủ; Zalo lỗi thì SMS; đổi ngày thì nhắc lại', async () => {
  const cs = ctx.c.configService;
  await cs.update('APPOINTMENT_REMIND_ENABLED', 'true', sys);
  await cs.update('APPOINTMENT_REMIND_HOUR', '17', sys);
  await cs.update('APPOINTMENT_REMIND_CHANNEL', 'ZALO_SMS', sys);
  await cs.update('ZALO_ZNS_REMIND_TEMPLATE_ID', '400100', sys);
  const tomorrow = addDays(vnToday(), 1);
  const a1 = await makeAppointment(1, { date: tomorrow });
  const a2 = await makeAppointment(2, { date: tomorrow, phone: '0912000099' }); // số này "không dùng Zalo"
  await makeAppointment(3, { date: tomorrow, status: 'CANCELLED' });
  await makeAppointment(4, { date: addDays(vnToday(), 2) });

  const zaloSent = []; const sms = [];
  const zalo = { sendTemplate: async (phone, tpl, data) => { await new Promise((r) => setTimeout(r, 5)); if (phone === '0912000099') throw new Error('-118'); zaloSent.push({ phone, tpl, data }); return {}; } };
  const sendSms = async (phone, text) => { sms.push({ phone, text }); };
  const at = (h) => () => new Date(`${vnToday()}T${String(h).padStart(2, '0')}:30:00+07:00`);
  const mk = (h) => createAppointmentReminder({ db: ctx.db, configService: cs, zalo, sendSms, logger: { warn() {}, info() {} }, now: at(h) });

  assert.equal(await mk(9).tick(), null, 'chưa tới 17 giờ');
  const results = await Promise.all([mk(18).tick(), mk(18).tick(), mk(18).tick()]);
  assert.equal(results.reduce((s, r) => s + r.sent, 0), 2, 'tổng cộng đúng 2 lịch, không trùng');
  assert.equal(zaloSent.length, 1);
  assert.equal(zaloSent[0].tpl, '400100');
  assert.equal(zaloSent[0].data.booking_code, a1);
  assert.match(zaloSent[0].data.date, /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(sms.length, 1, 'số không dùng Zalo -> SMS');
  assert.match(sms[0].text, new RegExp(`nhac lich nop ho so .* ma ${a2}`));
  assert.doesNotMatch(sms[0].text, /[à-ỹ]/, 'SMS không dấu');
  assert.equal((await mk(19).tick()).sent, 0, 'không nhắc lần 2');
  const { rows } = await ctx.db.query('SELECT code, remind_status, remind_channel FROM appointments WHERE code IN (?, ?) ORDER BY code', [a1, a2]);
  assert.deepEqual(rows.map((r) => [r.remind_status, r.remind_channel]).sort(), [['SENT', 'SMS'], ['SENT', 'ZALO']]);

  // Đổi sang ngày khác -> trạng thái nhắc được xóa để nhắc lại theo ngày mới
  const { rows: [ns] } = await ctx.db.query("INSERT INTO appointment_slots (slot_date, start_time, end_time, capacity) VALUES (?, '10:00', '11:00', 5) RETURNING id", [addDays(vnToday(), 3)]);
  await ctx.db.query('UPDATE appointment_slots SET booked_count = 1 WHERE id = (SELECT slot_id FROM appointments WHERE code = ?)', [a1]);
  const rs = await request(ctx.app).post(`/api/appointments/${a1}/reschedule`).send({ slotId: Number(ns.id) });
  assert.equal(rs.status, 200, JSON.stringify(rs.body));
  const { rows: [after] } = await ctx.db.query('SELECT remind_status FROM appointments WHERE code = ?', [a1]);
  assert.equal(after.remind_status, null);

  // Kênh chỉ ZALO: lỗi thì ghi FAILED, không gửi SMS
  await cs.update('APPOINTMENT_REMIND_CHANNEL', 'ZALO', sys);
  await makeAppointment(5, { date: tomorrow, phone: '0912000099' });
  const r = await mk(18).tick();
  assert.equal(r.failed, 1);
  assert.equal(sms.length, 1);
  await cs.update('APPOINTMENT_REMIND_ENABLED', 'false', sys);
  assert.equal(await mk(18).tick(), null, 'tắt thì không gửi');
});
