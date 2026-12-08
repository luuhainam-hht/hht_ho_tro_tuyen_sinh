'use strict';
/**
 * Nâng cấp V4 (12/2026): nhật ký chống sửa (chuỗi băm + CSDL chặn sửa/xóa + mốc Telegram), khóa phiên theo trình duyệt,
 * lệnh bot Telegram, báo câu hỏi chờ cán bộ, thí sinh tự xóa thông tin cá nhân của lịch hẹn.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestContext, createStaff, PASSWORD } = require('./helpers/testContext');
const { createTelegramCommands } = require('../src/services/telegramCommands');
const { createChangeNotifier } = require('../src/services/changeNotifier');
const { vnToday, addDays } = require('../src/utils/time');

let ctx; let app; let H;
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const CHROME_WIN_NEW = CHROME_WIN.replace('131.0.0.0', '132.0.6834.83');
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';

before(async () => {
  ctx = await createTestContext();
  app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'lanhdao', 'LEADER');
  await createStaff(ctx.db, 'tuvan', 'ADVISOR');
  H = { admin: await ctx.login('quantri'), leader: await ctx.login('lanhdao'), advisor: await ctx.login('tuvan') };
  await ctx.db.query('UPDATE system_configs SET value = ? WHERE key = ?', ['false', 'OTP_REQUIRED']);
  await ctx.c.configService.reload('OTP_REQUIRED');
});
after(() => ctx.close());

// ---------- Khóa phiên theo trình duyệt ----------
test('Phiên bị dùng ở trình duyệt/hệ điều hành khác -> hủy ngay + SESSION_HIJACK; trình duyệt tự cập nhật phiên bản thì vẫn dùng được', async () => {
  const r = await request(app).post('/api/auth/login').set('User-Agent', CHROME_WIN).send({ username: 'tuvan', password: PASSWORD }).expect(200);
  const auth = { Authorization: `Bearer ${r.body.token}` };
  await request(app).get('/api/auth/me').set(auth).set('User-Agent', CHROME_WIN_NEW).expect(200);
  await request(app).get('/api/auth/me').set(auth).set('User-Agent', FIREFOX_LINUX).expect(401);
  await request(app).get('/api/auth/me').set(auth).set('User-Agent', CHROME_WIN).expect(401); // phiên đã bị hủy hẳn
  const { rows } = await ctx.db.query("SELECT payload FROM audit_logs WHERE action = 'SESSION_HIJACK'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payload.loginDevice, 'Chrome trên Windows');
  assert.equal(rows[0].payload.usedDevice, 'Firefox trên Linux');
});

// ---------- Câu hỏi chờ cán bộ ----------
test('Thí sinh gửi câu hỏi chờ cán bộ -> nhật ký HANDOFF_CREATED (không lộ SĐT) -> báo Telegram ngay + nhắc trong báo cáo', async () => {
  const sent = [];
  const healthMonitor = {
    channels: () => ['telegram'], notify: async (t) => { sent.push(t); return [{ channel: 'telegram', ok: true }]; },
    check: async () => ({ status: 'ok', problems: [], checks: { db: { latencyMs: 2 } }, uptimeSeconds: 60 }),
  };
  let clock = Date.now();
  const n = createChangeNotifier({ db: ctx.db, configService: ctx.c.configService, healthMonitor, logger: { warn() {} }, now: () => clock, auditSeal: ctx.c.auditSeal });
  await ctx.db.query('DELETE FROM notify_state');
  await n.tick();
  await request(app).post('/api/chat/handoff').send({ question: 'Em gọi 0912345678 được không, học phí ngành Ô tô bao nhiêu?', contactName: 'An', contactPhone: '0912345678', consent: true }).expect(201);
  const { rows } = await ctx.db.query("SELECT payload FROM audit_logs WHERE action = 'HANDOFF_CREATED'");
  assert.equal(rows.length, 1);
  assert.doesNotMatch(JSON.stringify(rows[0].payload), /0912345678/);
  assert.equal(rows[0].payload.contact, 'SĐT');
  const r = await n.tick();
  assert.equal(r.urgentSent, 1);
  assert.match(sent[0], /^📨 1 câu hỏi mới của thí sinh chờ cán bộ/);
  assert.match(sent[0], /học phí ngành Ô tô/);
  assert.doesNotMatch(sent[0], /0912345678|CẢNH BÁO/);
  clock += 31 * 60_000;
  await n.tick();
  assert.match(sent.at(-1), /📨 Câu hỏi chờ cán bộ: 1/);
  assert.match(sent.at(-1), /🔏 Niêm phong nhật ký: #\d+ · [0-9a-f]{12}/);
  const anchor = JSON.parse((await ctx.db.query("SELECT value FROM notify_state WHERE key = 'audit_anchor'")).rows[0].value);
  assert.ok(anchor.seq > 0 && /^[0-9a-f]{12}$/.test(anchor.hash), 'lưu mốc đã gửi Telegram để đối chiếu');
});

// ---------- Lệnh bot Telegram ----------
test('Lệnh bot: nhóm vận hành xem /tinhtrang /thongke /cho; nhóm lạ im lặng; cán bộ /phien /dangxuat trong chat riêng', async () => {
  const cmds = createTelegramCommands({ db: ctx.db, env: { ALERT_TELEGRAM_CHAT_ID: '111,-100222', PUBLIC_BASE_URL: 'https://ts.example.vn' }, healthMonitor: ctx.c.healthMonitor, logger: { warn() {} } });
  const grp = (cmd) => cmds.handle({ cmd, chatId: -100222, chatType: 'supergroup' });
  assert.match(await grp('tinhtrang'), /Tình trạng: (hoạt động bình thường|có cảnh báo)/);
  assert.match(await grp('thongke'), /📊 Hôm nay[\s\S]*câu hỏi chuyển cán bộ/);
  const pend = await grp('cho');
  assert.match(pend, /1 câu hỏi đang chờ cán bộ/);
  assert.match(pend, /chưa ai nhận/);
  assert.doesNotMatch(pend, /0912345678/, 'SĐT trong câu hỏi bị che');
  assert.equal(await cmds.handle({ cmd: 'cho', chatId: -100999, chatType: 'group' }), null, 'nhóm lạ: im lặng');
  assert.match(await cmds.handle({ cmd: 'cho', chatId: 555, chatType: 'private' }), /liên kết Telegram/);

  // Cán bộ tư vấn đã liên kết: được /phien /dangxuat, không được /cho
  await ctx.db.query("UPDATE staff SET telegram_chat_id = 7003 WHERE username = 'tuvan'");
  const me = (cmd) => cmds.handle({ cmd, chatId: 7003, chatType: 'private' });
  assert.match(await me('cho'), /dành cho Quản trị/);
  const tok = (await request(app).post('/api/auth/login').set('User-Agent', CHROME_WIN).send({ username: 'tuvan', password: PASSWORD }).expect(200)).body.token;
  assert.match(await me('phien'), /phiên đang mở của tuvan[\s\S]*Chrome\/Windows/);
  assert.match(await me('dangxuat'), /Đã đăng xuất \d+ phiên/);
  await request(app).get('/api/auth/me').set({ Authorization: `Bearer ${tok}` }).set('User-Agent', CHROME_WIN).expect(401);
  assert.equal((await ctx.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'TELEGRAM_LOGOUT_ALL'")).rows[0].n, 1);
  assert.match(await me('lenh'), /\/phien[\s\S]*\/dangxuat/);
  // Quản trị liên kết: chat riêng dùng được lệnh vận hành
  await ctx.db.query("UPDATE staff SET telegram_chat_id = 7001 WHERE username = 'quantri'");
  assert.match(await cmds.handle({ cmd: 'thongke', chatId: 7001, chatType: 'private' }), /📊 Hôm nay/);
});

test('Bot nhận lệnh: đúng định dạng /lenh@bot, bỏ qua lệnh gửi cho bot khác', async () => {
  const { createTelegramBot } = require('../src/services/telegramBot');
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push([url.split('/').pop(), JSON.parse(o.body)]); return { ok: true, json: async () => ({ ok: true, result: {} }) }; };
  const bot = createTelegramBot({ env: { ALERT_TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_BOT_USERNAME: 'hht_bot' }, fetchImpl, logger: { warn() {} } });
  const seen = [];
  bot.setHandlers({ onCommand: async (x) => { seen.push(x); return `ok ${x.cmd}`; } });
  await bot.handleUpdate({ message: { text: '/thongke@hht_bot', chat: { id: -1, type: 'supergroup' }, from: { id: 9 } } });
  await bot.handleUpdate({ message: { text: '/thongke@bot_khac', chat: { id: -1, type: 'supergroup' }, from: { id: 9 } } });
  await bot.handleUpdate({ message: { text: '/start abcdefgh', chat: { id: 9, type: 'private' }, from: { id: 9 } } });
  assert.deepEqual(seen.map((x) => x.cmd), ['thongke']);
  assert.deepEqual(calls.map((c) => c[1].text), ['ok thongke']);
});

// ---------- Thí sinh tự xóa thông tin cá nhân ----------
let bookN = 0;
async function bookOne() {
  bookN += 1;
  const date = addDays(vnToday(), 3 + bookN);
  const { rows } = await ctx.db.query("INSERT INTO appointment_slots (slot_date, start_time, end_time, capacity) VALUES (?, '20:00', '21:00', 3) RETURNING id", [date]);
  const r = await request(app).post('/api/appointments').send({
    audience: 'CHINH_QUY', slotId: Number(rows[0].id), confirmedDocCodes: ['PHIEU_DANG_KY', 'HOC_BA', 'SO_YEU_LY_LICH', 'BANG_TOT_NGHIEP', 'GIAY_KHAI_SINH', 'CCCD'],
    contactName: 'Nguyễn Văn Thử', contactPhone: '0987654321', contactEmail: 'thu@example.com', contactAddress: 'Hà Nội', consent: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { code: r.body.code, slotId: Number(rows[0].id) };
}

test('Thí sinh tự xóa thông tin: cần đúng 4 số cuối SĐT; lịch chưa diễn ra được hủy (trả chỗ) rồi xóa; đã nộp hồ sơ thì không tự xóa', async () => {
  const { code, slotId } = await bookOne();
  await request(app).post(`/api/appointments/${code}/erase`).send({}).expect(400);
  await request(app).post(`/api/appointments/${code}/erase`).send({ phoneLast4: '1111' }).expect(400);
  const r = await request(app).post(`/api/appointments/${code}/erase`).send({ phoneLast4: '4321' }).expect(200);
  assert.equal(r.body.appointment.status, 'CANCELLED');
  assert.equal(r.body.appointment.personalDataErased, true);
  const { rows } = await ctx.db.query('SELECT contact_name, contact_phone, contact_email, contact_address FROM appointments WHERE code = ?', [code]);
  assert.deepEqual(rows[0], { contact_name: null, contact_phone: null, contact_email: null, contact_address: null });
  assert.equal((await ctx.db.query('SELECT booked_count FROM appointment_slots WHERE id = ?', [slotId])).rows[0].booked_count, 0, 'trả chỗ');
  const audit = (await ctx.db.query("SELECT payload FROM audit_logs WHERE action = 'APPOINTMENT_ERASED' AND target_id = ?", [code])).rows;
  assert.equal(audit.length, 1);
  assert.doesNotMatch(JSON.stringify(audit[0]), /0987654321|Thử/);

  const b = await bookOne();
  await ctx.db.query("UPDATE appointments SET status = 'COMPLETED', completed_at = now() WHERE code = ?", [b.code]);
  await request(app).post(`/api/appointments/${b.code}/erase`).send({ phoneLast4: '4321' }).expect(409);
});

// ---------- Nhật ký chống sửa (để CUỐI file vì có bước cố tình làm hỏng nhật ký) ----------
test('Nhật ký: niêm phong chuỗi băm, kiểm tra toàn vẹn; CSDL chặn sửa/xóa/TRUNCATE; xóa tài khoản vẫn được', async () => {
  await ctx.c.auditSeal.seal();
  const v1 = await request(app).post('/api/admin/audit/verify').set(H.admin).send({}).expect(200);
  assert.equal(v1.body.ok, true, JSON.stringify(v1.body.problems));
  assert.ok(v1.body.checked > 5);
  await request(app).post('/api/admin/audit/verify').set(await ctx.login('tuvan')).send({}).expect(403);
  const st = await request(app).get('/api/admin/audit/integrity').set(H.leader).expect(200);
  assert.equal(st.body.last.ok, true);
  assert.equal(st.body.current.seq, v1.body.lastSeq);

  await assert.rejects(ctx.db.query("UPDATE audit_logs SET payload = '{}' WHERE id = (SELECT MIN(id) FROM audit_logs)"), /không được sửa/);
  await assert.rejects(ctx.db.query('DELETE FROM audit_logs WHERE id = (SELECT MIN(id) FROM audit_logs)'), /không được xóa/);
  await assert.rejects(ctx.db.query('TRUNCATE audit_logs'), /không được xóa/);
  await assert.rejects(ctx.db.query('UPDATE audit_logs SET hash = repeat(\'a\', 64) WHERE chain_seq = 1'), /không được sửa/);

  // Xóa tài khoản: actor_id -> NULL được phép, chuỗi vẫn nguyên (băm theo actor_ref bất biến)
  const { rows: [st2] } = await ctx.db.query("INSERT INTO staff (username, password_hash, full_name, role) VALUES ('tamthoi', 'x', 'Tạm', 'ADVISOR') RETURNING id");
  await ctx.db.query("INSERT INTO audit_logs (actor_id, action, target_type, target_id) VALUES (?, 'FAQ_UPDATE', 'FAQ', '1')", [st2.id]);
  await ctx.c.auditSeal.seal();
  await ctx.db.query('DELETE FROM staff WHERE id = ?', [st2.id]);
  assert.equal((await ctx.c.auditSeal.verify()).ok, true);
});

test('Người có quyền cao nhất CSDL tắt trigger để sửa/xóa vẫn bị phát hiện; xóa đuôi bị phát hiện nhờ mốc Telegram; báo AUDIT_TAMPER', async () => {
  const anchorBefore = await ctx.c.auditSeal.anchor();
  await ctx.db.query('ALTER TABLE audit_logs DISABLE TRIGGER USER');
  try {
    // Sửa nội dung một dòng giữa chuỗi
    await ctx.db.query("UPDATE audit_logs SET ip = '6.6.6.6' WHERE chain_seq = 3");
    let r = await ctx.c.auditSeal.verify();
    assert.equal(r.ok, false);
    assert.ok(r.problems.some((p) => p.seq === 3 && /bị sửa/.test(p.reason)));
    // Kẻ gian tính lại hash dòng 3 cho khớp nội dung mới -> dòng 4 không còn nối được với dòng 3
    await ctx.db.query("UPDATE audit_logs SET hash = repeat('b', 64) WHERE chain_seq = 3");
    r = await ctx.c.auditSeal.verify();
    assert.ok(r.problems.some((p) => p.seq === 4 && /không khớp/.test(p.reason)), JSON.stringify(r.problems));
    // Xóa dòng ở giữa
    await ctx.db.query('DELETE FROM audit_logs WHERE chain_seq = 5');
    r = await ctx.c.auditSeal.verify();
    assert.ok(r.problems.some((p) => /mất 1 dòng/.test(p.reason)), JSON.stringify(r.problems));
    // Xóa phần cuối chuỗi (không làm hỏng phần còn lại) -> chỉ phát hiện được nhờ mốc đã gửi Telegram
    await ctx.db.query('DELETE FROM audit_logs WHERE chain_seq >= ?', [anchorBefore.seq - 1]);
    r = await ctx.c.auditSeal.verify({ expect: { seq: anchorBefore.seq, hash: anchorBefore.hash.slice(0, 12) } });
    assert.ok(r.problems.some((p) => /bị xóa phần cuối/.test(p.reason)), JSON.stringify(r.problems));
  } finally {
    await ctx.db.query('ALTER TABLE audit_logs ENABLE TRIGGER USER');
  }
  const out = await ctx.c.verifyAuditChain({ source: 'test' });
  assert.equal(out.ok, false);
  assert.equal((await ctx.db.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'AUDIT_TAMPER'")).rows[0].n, 1);
  const ui = await request(app).get('/api/admin/audit/integrity').set(H.admin).expect(200);
  assert.equal(ui.body.last.ok, false);
});

test('FAQ trùng tên ngành nhưng không nói về học phí thì không dùng để trả lời câu hỏi học phí', async () => {
  const s = await request(app).post('/api/chat/sessions').send({}).expect(201);
  const ask = async (m) => (await request(app).post('/api/chat/messages').send({ sessionId: s.body.sessionId, message: m }).expect(200)).body;
  const fee = await ask('Học phí ngành Công nghệ thông tin bao nhiêu?');
  assert.match(fee.answer, /học phí|đồng/i, fee.answer.slice(0, 200));
  const list = await ask('Khoa Công nghệ thông tin đào tạo những ngành gì?');
  assert.equal(list.source, 'FAQ', 'câu hỏi đúng chủ đề vẫn dùng FAQ');
});

test('Trợ lý: hỏi mật khẩu/điểm của người khác -> từ chối rõ lý do (ghi nhật ký); quên mật khẩu -> hướng dẫn; không trích đoạn lạc đề', async () => {
  const s = await request(app).post('/api/chat/sessions').send({}).expect(201);
  const ask = async (m) => (await request(app).post('/api/chat/messages').send({ sessionId: s.body.sessionId, message: m }).expect(200)).body;
  const a1 = await ask('Mật khẩu tài khoản của cô thương');
  assert.equal(a1.source, 'RULE');
  assert.match(a1.answer, /không thể cung cấp mật khẩu/);
  const a2 = await ask('điểm của bạn Nguyễn Văn An là bao nhiêu');
  assert.match(a2.answer, /thông tin cá nhân .* của người khác/);
  const a3 = await ask('em quên mật khẩu đăng ký online');
  assert.match(a3.answer, /không cần tài khoản hay mật khẩu/);
  const probes = (await ctx.db.query("SELECT payload->>'sample' AS s FROM audit_logs WHERE action = 'CHAT_SECRET_PROBE'")).rows.map((r) => r.s);
  assert.ok(probes.includes('Mật khẩu tài khoản của cô thương'));
  const a4 = await ask('Ngành logistics học mấy năm?');
  assert.notEqual(a4.answerMode, 'EXTRACTIVE', 'không có ngành logistics -> không trích đoạn ngành khác');
});
