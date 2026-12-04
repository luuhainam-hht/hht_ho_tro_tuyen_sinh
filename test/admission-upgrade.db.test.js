'use strict';
/**
 * Nâng cấp Phòng Tuyển sinh 12/2026 (PostgreSQL thật): hệ tuyển sinh thêm/sửa/xóa, xóa ngành, giới hạn chỉ tiêu ngành,
 * giới hạn hồ sơ theo ngày + báo vàng, OTP số điện thoại, liên hệ bắt buộc, kinh phí nhập học, câu hỏi gợi ý ngành,
 * nhật ký thao tác theo phạm vi, xuất danh sách lịch hẹn Excel/CSV.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const ExcelJS = require('exceljs');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { vnToday, addDays } = require('../src/utils/time');

const CNTT = 'Công nghệ thông tin';
let ctx; let app; const H = {};
let ua = 0;
const agent = (r) => r.set('User-Agent', `t-${(ua += 1)}`);
async function insertSlot(date, start, capacity) {
  const end = `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}${start.slice(2)}`;
  const { rows } = await ctx.db.query('INSERT INTO appointment_slots (slot_date, start_time, end_time, capacity) VALUES (?, ?, ?, ?) RETURNING id', [date, start, end, capacity]);
  return Number(rows[0].id);
}
async function setConfig(key, value) {
  await ctx.db.query('UPDATE system_configs SET value = ? WHERE key = ?', [String(value), key]);
  await ctx.c.configService.reload(key);
}
let phoneSeq = 0;
/** Đặt lịch đầy đủ: gửi OTP (chế độ DEMO trả mã) -> xác thực -> đặt. */
function bookWithOtp(slotId, extra = {}) {
  // Trả đối tượng có .expect(status) (không phải thenable) để gọi như supertest: await bookWithOtp(s).expect(201).
  return { expect: async (status) => (await bookRaw(slotId, extra)).expect(status) };
}
async function bookRaw(slotId, extra) {
  phoneSeq += 1;
  const phone = extra.contactPhone || `0977${String(100000 + phoneSeq).slice(-6)}`;
  const sent = await agent(request(app).post('/api/appointments/otp/send')).send({ phone }).expect(200);
  const v = await agent(request(app).post('/api/appointments/otp/verify')).send({ phone, code: sent.body.demoCode }).expect(200);
  return { expect: (st) => agent(request(app).post('/api/appointments')).send({
    audience: 'CHINH_QUY', slotId, contactName: 'Thí sinh', contactPhone: phone, contactEmail: 'a@b.vn', consent: true, otpToken: v.body.otpToken, ...extra,
  }).expect(st) };
}

before(async () => {
  ctx = await createTestContext();
  app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts', 'ADMISSION_OFFICE');
  await createStaff(ctx.db, 'khoacntt', 'FACULTY', { faculty: CNTT });
  await createStaff(ctx.db, 'tuvan', 'ADVISOR');
  for (const u of ['quantri', 'phongts', 'khoacntt', 'tuvan']) H[u] = await ctx.login(u);
  // Các test ở đây không khai giấy tờ; luật "đủ giấy bắt buộc mới đặt lịch" có test riêng trong appointments.db.test.js.
  await setConfig('APPOINTMENT_REQUIRE_COMPLETE', false);
});
after(() => ctx.close());

test('hệ tuyển sinh: Phòng TS thêm hệ mới -> dùng được cho ngành, hiện ở /api/meta; không xóa khi còn ngành tuyển', async () => {
  await request(app).post('/api/admin/catalog/levels').set(H.khoacntt).send({ abbr: 'LT', shortName: 'Liên thông', name: 'Liên thông TC lên CĐ' }).expect(403);
  const created = await request(app).post('/api/admin/catalog/levels').set(H.phongts)
    .send({ abbr: 'LT', shortName: 'Liên thông', name: 'Liên thông TC lên CĐ', educationLevels: ['HIGHER'], description: 'Dành cho người đã có bằng Trung cấp' }).expect(201);
  assert.equal(created.body.level.code, 'LT');
  const meta = (await request(app).get('/api/meta').expect(200)).body;
  assert.ok(meta.levelList.some((l) => l.code === 'LT' && l.abbr === 'LT'));
  const major = (await ctx.db.query('SELECT code FROM majors WHERE faculty = ? ORDER BY code LIMIT 1', [CNTT])).rows[0].code;
  await request(app).put(`/api/admin/catalog/majors/${major}`).set(H.phongts).send({ programs: [{ level: 'LT', duration: '1,5 năm', quotaCs1: 20 }] }).expect(200);
  const lt = (await request(app).get('/api/handbook/majors?level=LT').expect(200)).body.majors;
  assert.ok(lt.some((m) => m.code === major), 'bộ lọc trang Ngành học nhận hệ mới');
  await request(app).delete('/api/admin/catalog/levels/LT').set(H.phongts).expect(409);
  await request(app).put('/api/admin/catalog/levels/LT').set(H.phongts).send({ shortName: 'Liên thông CĐ', isActive: false }).expect(200);
  assert.ok(!(await request(app).get('/api/meta')).body.levelList.some((l) => l.code === 'LT'), 'hệ tạm ẩn không hiện công khai');
  await request(app).put(`/api/admin/catalog/majors/${major}`).set(H.phongts).send({ programs: [{ level: 'CAO_DANG', duration: '3 năm' }] }).expect(200);
  await request(app).delete('/api/admin/catalog/levels/LT').set(H.phongts).expect(200);
  const audit = await ctx.db.query("SELECT action FROM audit_logs WHERE target_type = 'LEVEL' ORDER BY id");
  assert.deepEqual(audit.rows.map((r) => r.action), ['LEVEL_CREATE', 'LEVEL_UPDATE', 'LEVEL_DELETE']);
});

test('ngành: thêm, sửa hỗ trợ học phí "cách tính khác", nhật ký ghi từ–đến, xóa (Khoa chỉ xóa ngành của khoa mình)', async () => {
  await request(app).post('/api/admin/catalog/majors').set(H.phongts).send({ code: 'TEST01', name: 'Ngành thử', faculty: 'Khoa thử', programs: [{ level: 'TRUNG_CAP', tuitionMin: 1500000 }] }).expect(201);
  await request(app).put('/api/admin/catalog/majors/TEST01').set(H.phongts).send({ supportMode: 'CUSTOM', supportCustom: 'Miễn 100% học phí giai đoạn TC' }).expect(200);
  const d = (await request(app).get('/api/handbook/majors/TEST01').expect(200)).body.major;
  assert.equal(d.support_mode, 'CUSTOM');
  assert.equal(d.support_custom, 'Miễn 100% học phí giai đoạn TC');
  const log = (await ctx.db.query("SELECT payload FROM audit_logs WHERE action = 'MAJOR_UPDATE' AND target_id = 'TEST01' ORDER BY id DESC LIMIT 1")).rows[0].payload;
  assert.deepEqual(log.changes.support_mode, { from: 'BY_TUITION', to: 'CUSTOM' });
  await request(app).delete('/api/admin/catalog/majors/TEST01').set(H.khoacntt).expect(403);
  await request(app).delete('/api/admin/catalog/majors/TEST01').set(H.tuvan).expect(403);
  await request(app).delete('/api/admin/catalog/majors/TEST01').set(H.phongts).expect(200);
  await request(app).get('/api/handbook/majors/TEST01').expect(404);
});

test('giới hạn chỉ tiêu ngành: báo vàng khi sắp đủ, đủ thì không đặt được, gợi ý ngành bỏ ngành đã đủ', async () => {
  const major = (await ctx.db.query('SELECT code FROM majors WHERE faculty = ? ORDER BY code DESC LIMIT 1', [CNTT])).rows[0].code;
  await request(app).put(`/api/admin/catalog/majors/${major}`).set(H.phongts).send({ quotaLimit: 2, quotaWarnAt: 1 }).expect(200);
  const day = addDays(vnToday(), 3);
  const s = await insertSlot(day, '08:00', 20);
  await bookWithOtp(s, { majorCode: major }).expect(201);
  const list = (await request(app).get('/api/handbook/majors').expect(200)).body.majors;
  assert.deepEqual(list.find((m) => m.code === major).quota_status, { status: 'WARN', remaining: 1, limit: 2 });
  await bookWithOtp(s, { majorCode: major }).expect(201);
  const full = await bookWithOtp(s, { majorCode: major }).expect(409);
  assert.equal(full.body.code, 'QUOTA_FULL');
  assert.equal((await request(app).get(`/api/handbook/majors/${major}`)).body.major.quota_status.status, 'FULL');
  await request(app).put(`/api/admin/catalog/majors/${major}`).set(H.phongts).send({ quotaLimit: '' }).expect(200);
  assert.equal((await request(app).get(`/api/handbook/majors/${major}`)).body.major.quota_status, null, 'bỏ giới hạn -> không chặn');
});

test('giới hạn hồ sơ theo ngày: chung + riêng từng ngày; báo vàng; đủ thì khóa ngày', async () => {
  const day = addDays(vnToday(), 5);
  const s1 = await insertSlot(day, '08:00', 10);
  await insertSlot(day, '09:00', 10);
  await request(app).put(`/api/admin/appointments/day-limits/${day}`).set(H.tuvan).send({ max: 2 }).expect(403); // tư vấn không chỉnh
  await request(app).put(`/api/admin/appointments/day-limits/${day}`).set(H.phongts).send({ max: 2 }).expect(200);
  await setConfig('APPOINTMENT_WARN_REMAINING', 1);
  await bookWithOtp(s1).expect(201);
  let d = (await request(app).get('/api/appointments/slots').expect(200)).body.days.find((x) => x.date === day);
  assert.equal(d.remaining, 1);
  assert.equal(d.warn, true);
  await bookWithOtp(s1).expect(201);
  d = (await request(app).get('/api/appointments/slots')).body.days.find((x) => x.date === day);
  assert.equal(d.full, true);
  assert.ok(d.slots.every((x) => x.remaining === 0));
  const r = await bookWithOtp(s1).expect(409);
  assert.match(r.body.error, /đủ 2 hồ sơ/);
  const cal = (await request(app).get('/api/admin/appointments/calendar').set(H.phongts).expect(200)).body.days.find((x) => x.date === day);
  assert.equal(cal.dayOverride, 2);
  await request(app).put(`/api/admin/appointments/day-limits/${day}`).set(H.phongts).send({ max: null }).expect(200);
  await bookWithOtp(s1).expect(201);
});

test('đặt lịch: bắt buộc họ tên/SĐT/email, địa chỉ không bắt buộc, SĐT phải xác thực OTP', async () => {
  await setConfig('OTP_REQUIRED', true);
  const s = await insertSlot(addDays(vnToday(), 6), '10:00', 10);
  const base = { audience: 'CHINH_QUY', slotId: s, contactName: 'An', contactPhone: '0966111222', contactEmail: 'an@x.vn', consent: true };
  await agent(request(app).post('/api/appointments')).send({ ...base, contactEmail: null }).expect(400);
  const noOtp = await agent(request(app).post('/api/appointments')).send(base).expect(400);
  assert.equal(noOtp.body.code, 'OTP_REQUIRED');
  await agent(request(app).post('/api/appointments')).send({ ...base, otpToken: 'gia-mao' }).expect(400);
  const sent = await agent(request(app).post('/api/appointments/otp/send')).send({ phone: '0966111222' }).expect(200);
  assert.match(sent.body.demoCode, /^\d{6}$/);
  await agent(request(app).post('/api/appointments/otp/send')).send({ phone: '0966111222' }).expect(429); // chờ gửi lại
  const wrong = String((Number(sent.body.demoCode) + 1) % 1000000).padStart(6, '0');
  await agent(request(app).post('/api/appointments/otp/verify')).send({ phone: '0966111222', code: wrong }).expect(400);
  const v = await agent(request(app).post('/api/appointments/otp/verify')).send({ phone: '0966111222', code: sent.body.demoCode }).expect(200);
  const ok = await agent(request(app).post('/api/appointments')).send({ ...base, otpToken: v.body.otpToken, contactAddress: 'Xã A, Hà Nội' }).expect(201);
  const a = (await request(app).get(`/api/admin/appointments/lookup/${ok.body.code}`).set(H.phongts).expect(200)).body;
  assert.equal(a.contactAddress, 'Xã A, Hà Nội');
  assert.equal(a.phoneVerified, true);
  // phiếu xác thực dùng một lần
  await request(app).post(`/api/appointments/${ok.body.code}/cancel`).expect(200);
  await agent(request(app).post('/api/appointments')).send({ ...base, otpToken: v.body.otpToken }).expect(400);
});

test('danh sách lịch hẹn + xuất Excel/CSV (kèm lịch sử), ghi nhật ký xuất file', async () => {
  const list = (await request(app).get('/api/admin/appointments/list').set(H.tuvan).expect(200)).body;
  assert.ok(list.total >= 5);
  assert.ok(list.items[0].code);
  const csv = await request(app).get('/api/admin/appointments/export?format=csv').set(H.phongts).expect(200);
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.ok(csv.text.startsWith('﻿STT,Mã hẹn,Ngày hẹn'));
  const x = await request(app).get('/api/admin/appointments/export?format=xlsx').set(H.phongts).buffer(true).parse((res, cb) => { const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ['Lịch hẹn', 'Lịch sử thay đổi']);
  assert.equal(wb.worksheets[0].getCell(3, 2).value, 'Mã hẹn');
  assert.ok(wb.worksheets[1].rowCount > 1);
  const n = (await ctx.db.query("SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'APPOINTMENT_EXPORT'")).rows[0].n;
  assert.equal(n, 2);
});

test('kinh phí nhập học: khoản chung + riêng, "trong đó" không cộng vào tổng, học bổng kèm điều kiện; Khoa chỉ sửa ngành của khoa', async () => {
  const major = (await ctx.db.query('SELECT code FROM majors WHERE faculty = ? ORDER BY code LIMIT 1', [CNTT])).rows[0].code;
  const other = (await ctx.db.query('SELECT code FROM majors WHERE faculty <> ? ORDER BY code LIMIT 1', [CNTT])).rows[0].code;
  const add = (b, h = H.phongts) => request(app).post('/api/admin/catalog/fees').set(h).send(b);
  await add({ kind: 'TUITION', majorCode: major, title: 'Học phí năm 1', amount: 10000000 }).expect(201);
  await add({ kind: 'FEE', majorCode: major, title: 'Đồng phục', amount: 300000, inTuition: true }).expect(201);
  await add({ kind: 'COLLECT', title: 'Bảo hiểm y tế', amount: 900000 }).expect(201);
  await add({ kind: 'SCHOLARSHIP', majorCode: major, title: 'Học bổng đầu vào', amount: 2000000, condition: 'Điểm thi ≥ 20' }).expect(201);
  await add({ kind: 'TUITION', title: 'x', amount: 1 }, H.khoacntt).expect(403);           // khoản chung: Khoa không thêm
  await add({ kind: 'FEE', majorCode: other, title: 'x', amount: 1 }, H.khoacntt).expect(403);
  await add({ kind: 'FEE', majorCode: major, title: 'Thẻ sinh viên', amount: 50000 }, H.khoacntt).expect(201);
  await add({ kind: 'FEE', title: 'Không có tiền' }).expect(400);
  const f = (await request(app).get(`/api/handbook/majors/${major}`).expect(200)).body.major.fees;
  assert.equal(f.total, 10000000 + 900000 + 50000);
  assert.equal(f.reductions[0].condition, 'Điểm thi ≥ 20');
  assert.equal(f.payable[0].kind, 'TUITION');
  const common = (await request(app).get('/api/handbook/fees').expect(200)).body;
  assert.equal(common.total, 900000);
  const live = await ctx.c.liveKnowledge.all('test-fee');
  assert.ok(live.some((c) => /Kinh phí nhập học ngành/.test(c.heading_path) && /Học bổng đầu vào/.test(c.content)), 'trợ lý biết kinh phí');
});

test('câu hỏi gợi ý ngành: thêm/sửa/ẩn/xóa; mỗi nhóm phải còn câu; bảng hỏi công khai cập nhật ngay; ưu tiên ngành', async () => {
  await request(app).get('/api/admin/recommend/questions').set(H.tuvan).expect(403);
  const created = await request(app).post('/api/admin/recommend/questions').set(H.phongts).send({ type: 'I', text: 'Em thích tìm hiểu cách robot hoạt động.' }).expect(201);
  let q = (await request(app).get('/api/recommend/questionnaire').expect(200)).body;
  assert.ok(q.riasecItems.some((i) => i.id === created.body.question.code));
  await request(app).put(`/api/admin/recommend/questions/${created.body.question.id}`).set(H.phongts).send({ isActive: false }).expect(200);
  q = (await request(app).get('/api/recommend/questionnaire')).body;
  assert.ok(!q.riasecItems.some((i) => i.id === created.body.question.code));
  const cIds = (await ctx.db.query("SELECT id FROM recommend_questions WHERE type = 'C' ORDER BY id")).rows.map((r) => r.id);
  await request(app).delete(`/api/admin/recommend/questions/${cIds[0]}`).set(H.phongts).expect(200);
  await request(app).delete(`/api/admin/recommend/questions/${cIds[1]}`).set(H.phongts).expect(200);
  await request(app).delete(`/api/admin/recommend/questions/${cIds[2]}`).set(H.phongts).expect(409); // nhóm C phải còn ít nhất 1 câu
  // làm bài với bộ câu mới
  q = (await request(app).get('/api/recommend/questionnaire')).body;
  const answers = { education: 'THPT', riasec: Object.fromEntries(q.riasecItems.map((i) => [i.id, i.type === 'I' ? 5 : 2])), subjects: {}, preferences: {} };
  const r1 = (await request(app).post('/api/recommend').send({ answers }).expect(200)).body;
  assert.ok(r1.results.length);
  await request(app).put('/api/admin/recommend/settings/RECOMMEND_PRIORITY_BOOST').set(H.phongts).send({ value: '0.3' }).expect(200);
  const target = (await ctx.db.query("SELECT code FROM majors WHERE is_active AND 'CAO_DANG' = ANY(levels) ORDER BY code DESC LIMIT 1")).rows[0].code;
  await request(app).put(`/api/admin/recommend/priorities/${target}`).set(H.phongts).send({ priority: true }).expect(200);
  const r2 = (await request(app).post('/api/recommend').send({ answers }).expect(200)).body;
  const hit = r2.results.find((x) => x.majorCode === target);
  if (hit) assert.ok(hit.reasons.some((t) => /ưu tiên tuyển sinh/.test(t)));
});

test('nhật ký thao tác: Phòng TS thấy thao tác tuyển sinh (không thấy tài khoản/AI); Tư vấn chỉ thấy của mình; giờ lọc theo ngày', async () => {
  await request(app).post('/api/admin/staff').set(H.quantri).send({ username: 'moi01', fullName: 'Cán bộ mới', role: 'ADVISOR' });
  const ts = (await request(app).get('/api/admin/audit?size=200').set(H.phongts).expect(200)).body;
  assert.equal(ts.scope, 'ADMISSION');
  assert.ok(ts.items.some((a) => a.target_type === 'LEVEL'));
  assert.ok(ts.items.some((a) => a.action === 'DAY_LIMIT_SET'));
  assert.ok(!ts.items.some((a) => ['STAFF', 'AI', 'AI_KEY'].includes(a.target_type)));
  const mine = (await request(app).get('/api/admin/audit?mine=true&size=200').set(H.phongts).expect(200)).body;
  assert.ok(mine.items.length && mine.items.every((a) => a.actor_id === mine.me));
  const tv = (await request(app).get('/api/admin/audit').set(H.tuvan).expect(200)).body;
  assert.equal(tv.scope, 'OWN');
  assert.ok(tv.items.every((a) => a.actor_id === tv.me));
  const all = (await request(app).get('/api/admin/audit?size=200').set(H.quantri).expect(200)).body;
  assert.equal(all.scope, 'ALL');
  const today = vnToday();
  const t = (await request(app).get(`/api/admin/audit?from=${today}&to=${today}`).set(H.phongts).expect(200)).body;
  assert.equal(t.total, ts.total);
  const old = (await request(app).get(`/api/admin/audit?to=${addDays(today, -1)}`).set(H.phongts).expect(200)).body;
  assert.equal(old.total, 0);
  const csv = await request(app).get('/api/admin/audit/export').set(H.phongts).expect(200);
  assert.match(csv.text, /^﻿Thời gian,Người thao tác/);
  assert.match(csv.text, /\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}/, 'thời gian dạng HH:mm dd/mm/yyyy');
});
