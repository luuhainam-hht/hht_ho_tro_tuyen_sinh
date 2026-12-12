'use strict';
/**
 * 12/2026 (đợt 3): kênh OTP Zalo/SMS do thí sinh chọn, điểm học tập (tiềm năng), tra cứu đăng ký, báo trạng thái qua Zalo,
 * khôi phục bản cũ, sao lưu, sự kiện tuyển sinh, thí sinh tiềm năng, nguồn thí sinh, báo cáo tuần, Nhập liệu AI mở rộng, SEO.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const request = require('supertest');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { vnToday, addDays } = require('../src/utils/time');
const { createOtpService } = require('../src/services/otpService');
const { createBackupService, decryptBackup } = require('../src/services/backupService');
const { createEventService } = require('../src/services/eventService');

let ctx; let app; const H = {};
const silent = { info() {}, warn() {}, error() {} };
async function setConfig(key, value) {
  await ctx.db.query('UPDATE system_configs SET value = ? WHERE key = ?', [String(value), key]);
  await ctx.c.configService.reload(key);
}
const otpToken = async (phone) => {
  await ctx.db.query('DELETE FROM otp_requests WHERE phone = ?', [phone]);
  const s = (await request(app).post('/api/appointments/otp/send').send({ phone, channel: 'SMS' }).expect(200)).body;
  return (await request(app).post('/api/appointments/otp/verify').send({ phone, code: s.demoCode }).expect(200)).body.otpToken;
};

test.before(async () => {
  ctx = await createTestContext(); app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts', 'ADMISSION_OFFICE');
  await createStaff(ctx.db, 'lanhdao', 'LEADER');
  await createStaff(ctx.db, 'covui', 'ADVISOR');
  for (const u of ['quantri', 'phongts', 'lanhdao', 'covui']) H[u] = await ctx.login(u);
});
test.after(() => ctx.close());

test('OTP: thí sinh chọn nhận qua Zalo hoặc SMS (ZALO_SMS); chế độ chỉ SMS/chỉ Zalo bỏ qua lựa chọn sai', async () => {
  const sent = [];
  const zalo = { sendOtp: async (phone) => { sent.push(['ZALO', phone]); } };
  const fetchImpl = async (url) => { sent.push(['SMS', String(url)]); return { ok: true, status: 200 }; };
  const otp = createOtpService({ db: ctx.db, configService: ctx.c.configService, logger: silent, zalo, fetchImpl });
  await setConfig('SMS_GATEWAY_URL', 'https://sms.example/send?to={phone}&msg={message}');
  await setConfig('OTP_MODE', 'ZALO_SMS');
  try {
    assert.deepEqual(otp.channelsFor(), ['ZALO', 'SMS']);
    let r = await otp.send('0911000001', { channel: 'SMS' });
    assert.equal(r.channel, 'SMS'); assert.equal(sent.at(-1)[0], 'SMS');
    r = await otp.send('0911000002', { channel: 'ZALO' });
    assert.equal(r.channel, 'ZALO'); assert.equal(sent.at(-1)[0], 'ZALO');
    assert.equal(r.demoCode, undefined, 'không lộ mã khi gửi thật');
    await setConfig('OTP_MODE', 'SMS');
    r = await otp.send('0911000003', { channel: 'ZALO' });
    assert.equal(r.channel, 'SMS', 'chế độ chỉ SMS');
    await setConfig('OTP_MODE', 'DEMO');
    r = (await request(app).post('/api/appointments/otp/send').send({ phone: '0911000004', channel: 'SMS' }).expect(200)).body;
    assert.equal(r.requested, 'SMS'); assert.ok(r.demoCode);
    await request(app).post('/api/appointments/otp/send').send({ phone: '0911000005', channel: 'FAX' }).expect(400);
  } finally {
    await setConfig('OTP_MODE', 'DEMO');
    await setConfig('SMS_GATEWAY_URL', '');
  }
});

test('Điểm học tập (không bắt buộc) lưu ở đăng ký xét tuyển; tra cứu bằng mã + SĐT; đổi trạng thái thì báo Zalo khi có mẫu', async () => {
  const { majors } = (await request(app).get('/api/handbook/majors').expect(200)).body;
  const m = majors.find((x) => x.levels.length);
  const phone = '0977111222';
  const base = { fullName: 'Nguyễn Văn Tiềm', phone, consent: true, wishes: [{ majorCode: m.code, level: m.levels[0] }] };
  await request(app).post('/api/registrations').send({ ...base, academicScore: 11, otpToken: await otpToken(phone) }).expect(400);
  const r = (await request(app).post('/api/registrations').send({ ...base, academicScore: '8.25', otpToken: await otpToken(phone) }).expect(201)).body;
  const row = (await request(app).get(`/api/admin/registrations?q=${phone}`).set(H.phongts).expect(200)).body.items[0];
  assert.equal(Number(row.academic_score), 8.25);

  await request(app).post('/api/registrations/lookup').send({ code: r.code, phone: '0977111223' }).expect(404);
  const look = (await request(app).post('/api/registrations/lookup').send({ code: r.code.toLowerCase(), phone }).expect(200)).body;
  assert.equal(look.status, 'NEW');
  assert.equal(look.name, 'N. V. Tiềm', 'chỉ hiện tên rút gọn');
  assert.equal(look.staff_note, undefined);

  const zaloSent = [];
  const orig = ctx.c.zalo.sendTemplate;
  ctx.c.zalo.sendTemplate = async (to, tpl, data) => { zaloSent.push({ to, tpl, data }); return {}; };
  try {
    const up1 = (await request(app).put(`/api/admin/registrations/${row.id}`).set(H.phongts).send({ status: 'CONTACTED' }).expect(200)).body;
    assert.equal(up1.notified, false, 'chưa có mẫu tin -> không gửi');
    await setConfig('ZALO_ZNS_STATUS_TEMPLATE_ID', '123456');
    const up2 = (await request(app).put(`/api/admin/registrations/${row.id}`).set(H.phongts).send({ status: 'CONFIRMED' }).expect(200)).body;
    assert.equal(up2.notified, true);
    assert.equal(zaloSent.length, 1);
    assert.equal(zaloSent[0].to, phone);
    assert.equal(zaloSent[0].data.status, 'Đã xác nhận');
    assert.equal(zaloSent[0].data.register_code, r.code);
    await request(app).put(`/api/admin/registrations/${row.id}`).set(H.phongts).send({ note: 'chỉ ghi chú' }).expect(200);
    assert.equal(zaloSent.length, 1, 'chỉ ghi chú -> không gửi');
  } finally {
    ctx.c.zalo.sendTemplate = orig;
    await setConfig('ZALO_ZNS_STATUS_TEMPLATE_ID', '');
  }
  const look2 = (await request(app).post('/api/registrations/lookup').send({ code: r.code, phone }).expect(200)).body;
  assert.equal(look2.status, 'CONFIRMED');
  assert.ok(look2.timeline.some((t) => t.status === 'CONFIRMED'));
});

test('Khôi phục bản cũ: sửa rồi khôi phục; dòng đã xóa thêm lại được; chỉ Phòng TS/Quản trị', async () => {
  const faq = (await ctx.db.query(`INSERT INTO faq_entries (question, answer, topic, status, admission_year) VALUES ('Câu thử khôi phục?', 'Trả lời gốc', 'KHAC', 'DRAFT', ?) RETURNING id`, [ctx.c.configService.get('CURRENT_ADMISSION_YEAR')])).rows[0];
  await ctx.db.query('UPDATE faq_entries SET answer = ? WHERE id = ?', ['Trả lời bị sửa nhầm', faq.id]);
  const revs = (await request(app).get(`/api/admin/archive/revisions?table=faq_entries&key=${faq.id}`).set(H.lanhdao).expect(200)).body.items;
  assert.equal(revs[0].old_data.answer, 'Trả lời gốc');
  await request(app).post(`/api/admin/archive/revisions/${revs[0].id}/restore`).set(H.lanhdao).expect(403);
  const out = (await request(app).post(`/api/admin/archive/revisions/${revs[0].id}/restore`).set(H.phongts).expect(200)).body;
  assert.equal(out.mode, 'UPDATE');
  assert.equal((await ctx.db.query('SELECT answer FROM faq_entries WHERE id = ?', [faq.id])).rows[0].answer, 'Trả lời gốc');
  // Xóa hẳn rồi thêm lại từ bản lưu
  await ctx.db.query('DELETE FROM faq_entries WHERE id = ?', [faq.id]);
  const del = (await request(app).get(`/api/admin/archive/revisions?table=faq_entries&key=${faq.id}`).set(H.phongts).expect(200)).body.items.find((x) => x.op === 'DELETE');
  const back = (await request(app).post(`/api/admin/archive/revisions/${del.id}/restore`).set(H.phongts).expect(200)).body;
  assert.equal(back.mode, 'INSERT');
  const again = (await ctx.db.query('SELECT question, answer FROM faq_entries WHERE id = ?', [faq.id])).rows[0];
  assert.equal(again.question, 'Câu thử khôi phục?');
  assert.ok((await ctx.db.query("SELECT 1 FROM audit_logs WHERE action = 'REVISION_RESTORED'")).rows.length >= 2);
});

test('Sao lưu: tải file đủ bảng (bỏ phiên/OTP), chỉ Quản trị; bản gửi Telegram mã hóa, giải mã được', async () => {
  await request(app).get('/api/admin/archive/backup/download').set(H.phongts).expect(403);
  const res = await request(app).get('/api/admin/archive/backup/download').set(H.quantri).buffer(true).parse((r, cb) => { const b = []; r.on('data', (x) => b.push(x)); r.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
  const doc = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
  assert.equal(doc.format, 'hht-backup');
  assert.ok(doc.tables.majors.length > 10);
  assert.ok(doc.tables.online_registrations.length >= 1);
  assert.equal(doc.tables.otp_requests, undefined);
  assert.equal(doc.tables.staff_sessions, undefined);

  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, file: opts.body.get('document') }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };
  const env = { ALERT_TELEGRAM_BOT_TOKEN: 't', ALERT_TELEGRAM_CHAT_ID: '-100', SECRET_ENCRYPTION_KEY: 'khoa-thu' };
  const bk = createBackupService({ db: ctx.db, env, configService: ctx.c.configService, logger: silent, fetchImpl });
  const info = await bk.nightly();
  assert.equal(info.sent, true);
  assert.match(calls[0].url, /sendDocument$/);
  const enc = Buffer.from(await calls[0].file.arrayBuffer());
  const plain = JSON.parse(zlib.gunzipSync(decryptBackup(enc, 'khoa-thu')).toString('utf8'));
  assert.ok(plain.tables.majors.length > 10);
  assert.throws(() => decryptBackup(enc, 'sai-khoa'));
  assert.equal((await bk.lastInfo()).sent, true);
});

test('Sự kiện tuyển sinh: Phòng TS tạo/công bố; thí sinh đăng ký (OTP), đủ chỗ thì chặn; nhắc hôm trước mỗi người 1 lần', async () => {
  const startsAt = `${addDays(vnToday(), 1)}T08:00:00+07:00`;
  await request(app).post('/api/admin/events').set(H.covui).send({ title: 'x', startsAt }).expect(403);
  const ev = (await request(app).post('/api/admin/events').set(H.phongts).send({ title: 'Ngày hội tư vấn 2027', startsAt, location: 'Hội trường A', capacity: 3 }).expect(201)).body;
  assert.equal((await request(app).get('/api/events').expect(200)).body.items.length, 0, 'bản nháp chưa hiện');
  await request(app).put(`/api/admin/events/${ev.id}`).set(H.phongts).send({ title: ev.title, startsAt, location: 'Hội trường A', capacity: 3, status: 'PUBLISHED' }).expect(200);
  const pub = (await request(app).get('/api/events').expect(200)).body.items;
  assert.equal(pub[0].remaining, 3);
  const p1 = '0933000001';
  await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Học sinh A', phone: p1, guests: 2, consent: true }).expect(400); // thiếu OTP
  const r1 = (await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Học sinh A', phone: p1, guests: 2, consent: true, otpToken: await otpToken(p1) }).expect(201)).body;
  assert.equal(r1.event.remaining, 1);
  const p2 = '0933000002';
  await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Học sinh B', phone: p2, guests: 2, consent: true, otpToken: await otpToken(p2) }).expect(409);
  await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Học sinh B', phone: p2, guests: 1, consent: true, otpToken: await otpToken(p2) }).expect(201);
  await request(app).delete(`/api/admin/events/${ev.id}`).set(H.phongts).expect(409);
  const regs = (await request(app).get(`/api/admin/events/${ev.id}/registrations`).set(H.phongts).expect(200)).body.items;
  assert.equal(regs.length, 2);

  const sms = [];
  await setConfig('SMS_GATEWAY_URL', 'https://sms.example/?p={phone}&m={message}');
  try {
    const svc = createEventService({ db: ctx.db, configService: ctx.c.configService, logger: silent, otpService: { required: () => true, sendSms: async (to, msg) => { sms.push([to, msg]); } } });
    const evening = new Date(`${vnToday()}T19:00:00+07:00`);
    const morning = new Date(`${vnToday()}T06:00:00+07:00`);
    assert.equal(await svc.remindTick(morning), 0, 'chưa tới giờ nhắc');
    assert.equal(await svc.remindTick(evening), 2);
    assert.equal(await svc.remindTick(evening), 0, 'mỗi người 1 lần');
    assert.match(sms[0][1], /Ngay hoi tu van 2027/);
  } finally { await setConfig('SMS_GATEWAY_URL', ''); }
});

test('Thí sinh tiềm năng: gom theo SĐT, giai đoạn tự suy ra, nhãn theo điểm; cán bộ đổi giai đoạn; gửi Zalo chỉ người đã đồng ý', async () => {
  await request(app).get('/api/admin/prospects').set(H.covui).expect(200);
  const list = (await request(app).get('/api/admin/prospects?q=0977111222').set(H.covui).expect(200)).body;
  const x = list.items[0];
  assert.equal(x.phone, '0977111222');
  assert.equal(x.score, 8.25);
  assert.equal(x.stage, 'REGISTERED', 'đăng ký đã xác nhận -> đã đăng ký');
  const high = (await request(app).get('/api/admin/prospects?potential=HIGH').set(H.covui).expect(200)).body;
  assert.ok(high.items.some((i) => i.phone === '0977111222'));
  const ev = (await request(app).get('/api/admin/prospects?kind=EVENT').set(H.covui).expect(200)).body;
  assert.ok(ev.items.length >= 2);

  await request(app).put('/api/admin/prospects/0977111222').set(H.covui).send({ stage: 'XYZ' }).expect(400);
  await request(app).put('/api/admin/prospects/0900000000').set(H.covui).send({ stage: 'LOST' }).expect(404);
  await request(app).put('/api/admin/prospects/0977111222').set(H.covui).send({ stage: 'ENROLLED', note: 'Đã nhập học CS1' }).expect(200);
  const after = (await request(app).get('/api/admin/prospects?stage=ENROLLED').set(H.covui).expect(200)).body.items;
  assert.equal(after[0].note, 'Đã nhập học CS1');
  assert.equal(after[0].manual_stage, 'ENROLLED');

  await request(app).post('/api/admin/prospects/campaign').set(H.covui).send({ phones: ['0977111222'] }).expect(403);
  await request(app).post('/api/admin/prospects/campaign').set(H.phongts).send({ phones: ['0977111222'] }).expect(409); // chưa có mẫu
  await setConfig('ZALO_ZNS_CAMPAIGN_TEMPLATE_ID', '999');
  const sent = [];
  const orig = ctx.c.zalo.sendTemplate;
  ctx.c.zalo.sendTemplate = async (to, tpl, data) => { sent.push({ to, tpl, data }); return {}; };
  try {
    await ctx.db.query(`UPDATE event_registrations SET consent = FALSE WHERE phone = '0933000002'`);
    const r = (await request(app).post('/api/admin/prospects/campaign').set(H.phongts).send({ phones: ['0977111222', '0933000002'] }).expect(200)).body;
    assert.equal(r.sent, 1);
    assert.equal(r.skippedNoConsent, 1);
    assert.equal(sent[0].data.customer_name, 'Nguyễn Văn Tiềm');
  } finally { ctx.c.zalo.sendTemplate = orig; await setConfig('ZALO_ZNS_CAMPAIGN_TEMPLATE_ID', ''); }

  const xlsx = await request(app).get('/api/admin/prospects/export?format=csv').set(H.phongts).expect(200);
  assert.match(xlsx.text, /Nguyễn Văn Tiềm/);
});

test('Báo cáo lãnh đạo có nguồn thí sinh; báo cáo tuần xem trước được', async () => {
  const r = (await request(app).get('/api/admin/reports/leader').set(H.lanhdao).expect(200)).body;
  assert.ok(r.sources.some((s) => s.source === 'direct' && s.registrations >= 1));
  const w = (await request(app).get('/api/admin/reports/weekly').set(H.lanhdao).expect(200)).body;
  assert.match(w.text, /Báo cáo tuần tuyển sinh HHT/);
  assert.match(w.text, /Đăng ký xét tuyển/);
  await request(app).post('/api/admin/reports/weekly/send').set(H.lanhdao).expect(409); // chưa có kênh Telegram trong test
  const notMonday = await ctx.c.weeklyReport.run(new Date('2026-12-15T01:00:00Z')); // thứ Ba
  assert.equal(notMonday.skipped, 'not-monday');
});

test('Nhập liệu AI mở rộng: dán bảng lịch tuyển sinh, hồ sơ cần nộp, đội ngũ tư vấn -> duyệt -> nạp', async () => {
  const paste = async (text) => { const r = (await request(app).post('/api/admin/import/paste').set(H.phongts).send({ text }).expect(201)).body; return { ...r.batch, rows: r.rows }; };
  const apply = async (b) => (await request(app).post(`/api/admin/import/${b.id}/apply`).set(H.phongts).expect(200)).body;

  let b = await paste('Đợt tuyển sinh\tTừ ngày\tĐến ngày\tChi tiết\nĐợt thử nghiệm 1\t01/03/2027\t30/04/2027\tNhận hồ sơ trực tiếp');
  assert.equal(b.tables[0].kind, 'SCHEDULE');
  let out = await apply(b);
  assert.equal(out.ok, 1);
  const sch = (await ctx.db.query("SELECT date_from::text, date_to::text FROM admission_items WHERE kind = 'SCHEDULE' AND title = 'Đợt thử nghiệm 1'")).rows[0];
  assert.deepEqual(sch, { date_from: '2027-03-01', date_to: '2027-04-30' });

  b = await paste('Tên giấy tờ\tĐối tượng\tLoại bản\tSố lượng\tBắt buộc\nGiấy khám sức khỏe thử\tHệ 9+\tBản chính\t1\tCó');
  assert.equal(b.tables[0].kind, 'DOC');
  out = await apply(b);
  assert.equal(out.ok, 1);
  const doc = (await ctx.db.query("SELECT audience, copy_type, quantity, is_mandatory, code FROM admission_items WHERE kind = 'DOC_CHECKLIST' AND title = 'Giấy khám sức khỏe thử'")).rows[0];
  assert.equal(doc.audience, 'HE_9_PLUS'); assert.equal(doc.copy_type, 'ORIGINAL'); assert.equal(doc.quantity, 1); assert.ok(doc.code);

  b = await paste('Họ tên\tChức vụ\tSố điện thoại\tHệ tư vấn\nCô Thử Nghiệm\tCán bộ tư vấn\t0912 345 678\tTC, CĐ');
  assert.equal(b.tables[0].kind, 'CONSULTANT');
  out = await apply(b);
  assert.equal(out.ok, 1);
  const card = (await ctx.db.query("SELECT phone, consult_levels FROM contact_cards WHERE full_name = 'Cô Thử Nghiệm'")).rows[0];
  assert.equal(card.phone, '0912345678');
  assert.deepEqual(card.consult_levels.sort(), ['CAO_DANG', 'TRUNG_CAP']);
  // Dán lại cùng người với số mới -> cập nhật, không thêm trùng
  b = await paste('Họ tên\tSố điện thoại\nCô Thử Nghiệm\t0912345679');
  assert.equal(b.rows[0].action, 'UPDATE');

  // File Word có bảng -> nhận như Excel
  const w = (await request(app).post('/api/admin/import/file').set(H.phongts).attach('file', require('node:path').join(__dirname, 'fixtures', 'lich-tuyen-sinh.docx')).expect(201)).body;
  assert.equal(w.batch.tables[0].kind, 'SCHEDULE');
  assert.equal(w.rows.length, 2);
  assert.deepEqual(w.rows.map((r) => r.action), ['CREATE', 'CREATE']);
  // PDF/Word không có bảng mà chưa có khóa AI -> báo rõ
  await request(app).post('/api/admin/import/file').set(H.phongts).attach('file', Buffer.from('%PDF-1.4 hỏng'), 'thong-bao.pdf').expect(400);
});

test('SEO: trang chi tiết ngành có tiêu đề/mô tả/thẻ chia sẻ + JSON-LD từ CSDL; sitemap, robots', async () => {
  const { majors } = (await request(app).get('/api/handbook/majors').expect(200)).body;
  const m = majors[0];
  const html = (await request(app).get(`/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`).expect(200)).text;
  assert.ok(html.includes(`<title>Ngành ${m.name.replace(/&/g, '&amp;')} – Tuyển sinh HHT</title>`));
  assert.match(html, /<meta property="og:title" content="Ngành /);
  assert.match(html, /<link rel="canonical" href="[^"]*nganh-chi-tiet\.html\?code=/);
  assert.match(html, /"@type":"Course"/);
  const home = (await request(app).get('/').expect(200)).text;
  assert.match(home, /"@type":"EducationalOrganization"/);
  assert.match(home, /og:site_name/);
  const admin = (await request(app).get('/admin.html').expect(200)).text;
  assert.doesNotMatch(admin, /og:site_name/, 'trang quản trị không chèn thẻ chia sẻ');
  const sm = (await request(app).get('/sitemap.xml').expect(200)).text;
  assert.ok(sm.includes(`nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`));
  assert.match(sm, /su-kien\.html/);
  const rb = (await request(app).get('/robots.txt').expect(200)).text;
  assert.match(rb, /Disallow: \/admin/);
  assert.match(rb, /Sitemap: .*\/sitemap\.xml/);
});

test('Đợt 4: khung Tin nhắn Zalo (lưu mẫu, gửi thử), lịch sử cũ → mới, nhắc sự kiện bằng tay, sao lưu không kèm ảnh', async () => {
  // Khung mẫu tin Zalo: chỉ Quản trị; kiểm tra định dạng; gửi thử dùng giá trị mẫu
  await request(app).get('/api/admin/system/zalo/templates').set(H.phongts).expect(403);
  const t = (await request(app).get('/api/admin/system/zalo/templates').set(H.quantri).expect(200)).body;
  assert.deepEqual(t.items.map((x) => x.kind), ['REMIND', 'STATUS', 'EVENT', 'CAMPAIGN']);
  assert.ok(t.items.find((x) => x.kind === 'STATUS').vars.includes('code'));
  await request(app).put('/api/admin/system/zalo/templates').set(H.quantri).send({ items: [{ kind: 'STATUS', templateId: 'abc', data: '' }] }).expect(400);
  await request(app).put('/api/admin/system/zalo/templates').set(H.quantri).send({ items: [{ kind: 'STATUS', templateId: '111', data: '{hỏng' }] }).expect(400);
  await request(app).post('/api/admin/system/zalo/templates/test').set(H.quantri).send({ kind: 'EVENT', phone: '0911222333' }).expect(409);
  const saved = (await request(app).put('/api/admin/system/zalo/templates').set(H.quantri)
    .send({ items: [{ kind: 'EVENT', templateId: '424242', data: '{"ten":"{name}","su_kien":"{title}"}' }] }).expect(200)).body;
  assert.equal(saved.changed, 2);
  const sent = [];
  const orig = ctx.c.zalo.sendTemplate;
  ctx.c.zalo.sendTemplate = async (to, tpl, data) => { sent.push({ to, tpl, data }); return { msgId: 'm1' }; };
  try {
    const r = (await request(app).post('/api/admin/system/zalo/templates/test').set(H.quantri).send({ kind: 'EVENT', phone: '0911222333' }).expect(200)).body;
    assert.deepEqual(r.data, { ten: 'Nguyễn Văn A', su_kien: 'Ngày hội tư vấn tuyển sinh' });
    assert.equal(sent[0].tpl, '424242');
  } finally {
    ctx.c.zalo.sendTemplate = orig;
    const cleanup = await request(app).put('/api/admin/system/zalo/templates').set(H.quantri).send({ items: [{ kind: 'EVENT', templateId: '', data: '{"customer_name":"{name}"}' }] });
    assert.equal(cleanup.status, 200, JSON.stringify(cleanup.body));
  }

  // Lịch sử: mỗi lần sửa có giá trị cũ và mới
  const faq = (await ctx.db.query(`INSERT INTO faq_entries (question, answer, topic, status, admission_year) VALUES ('Câu cũ mới?', 'A1', 'KHAC', 'DRAFT', ?) RETURNING id`, [ctx.c.configService.get('CURRENT_ADMISSION_YEAR')])).rows[0];
  await ctx.db.query('UPDATE faq_entries SET answer = ? WHERE id = ?', ['A2', faq.id]);
  await ctx.db.query('UPDATE faq_entries SET answer = ? WHERE id = ?', ['A3', faq.id]);
  const revs = (await request(app).get(`/api/admin/archive/revisions?table=faq_entries&key=${faq.id}`).set(H.phongts).expect(200)).body.items;
  assert.deepEqual(revs.map((r) => [r.old_data.answer, r.new_data.answer]), [['A2', 'A3'], ['A1', 'A2']]);

  // Nhắc sự kiện bằng tay
  const due = (await request(app).get('/api/admin/events/remind-due').set(H.phongts).expect(200)).body;
  assert.equal(due.autoOn, false, 'chưa có mẫu Zalo/cổng SMS');
  assert.ok(due.items.length >= 2 && due.items[0].time);
  const one = due.items.find((x) => x.reminded_at);
  assert.ok(one, 'người đã được nhắc tự động ở bài trước vẫn hiện, đánh dấu đã nhắc');
  await ctx.db.query('UPDATE event_registrations SET reminded_at = NULL WHERE id = ?', [one.id]);
  await request(app).put(`/api/admin/events/registrations/${one.id}/reminded`).set(H.phongts).expect(200);
  assert.ok((await ctx.db.query('SELECT reminded_at FROM event_registrations WHERE id = ?', [one.id])).rows[0].reminded_at);

  // Sao lưu không kèm ảnh
  const res = await request(app).get('/api/admin/archive/backup/download?media=0').set(H.quantri).buffer(true)
    .parse((r, cb) => { const b = []; r.on('data', (x) => b.push(x)); r.on('end', () => cb(null, Buffer.concat(b))); }).expect(200);
  assert.match(res.headers['content-disposition'], /khong-anh/);
  const doc = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
  assert.equal(doc.withMedia, false);
  assert.equal(doc.tables.media_files, undefined);
  assert.ok(doc.tables.majors.length > 10);
});

test('Hồ sơ khoa: Khoa CNTT có sẵn (ban chủ nhiệm, ảnh trưởng khoa); Phòng TS sửa, thêm giảng viên; Cán bộ Khoa chỉ sửa khoa mình', async () => {
  const pub = (await request(app).get(`/api/handbook/faculties/${encodeURIComponent('Công nghệ thông tin')}`).expect(200)).body.faculty;
  assert.equal(pub.hasContent, true);
  assert.equal(pub.founded, '25/06/2009');
  const lead = pub.people.find((p) => p.title === 'Trưởng khoa');
  assert.equal(lead.photoUrl, '/img/team/kieu-thanh-chung.jpg');
  assert.ok(pub.majors.length >= 1 && pub.majors.every((m) => m.code && m.name));
  await request(app).get('/api/handbook/faculties/Kh%C3%B4ng%20c%C3%B3').expect(404);

  const list = (await request(app).get('/api/admin/faculties').set(H.phongts).expect(200)).body.items;
  assert.ok(list.length >= 8);
  const beauty = list.find((x) => x.name === 'Chăm sóc sắc đẹp');
  assert.equal(beauty.completeness, 0);

  const body = { founded: '2015', phone: '024 1234 5678', email: 'csd@hht.edu.vn', intro: 'Khoa đào tạo chăm sóc sắc đẹp.', orientations: ['Chuẩn Hàn Quốc', ''],
    people: [{ group: 'LEADER', title: 'Trưởng khoa', name: 'ThS. Nguyễn Thị B' }, { group: 'TEACHER', title: 'Giảng viên', name: 'Cô C', photoPath: '/../etc/passwd' }] };
  await request(app).put(`/api/admin/faculties/${encodeURIComponent('Chăm sóc sắc đẹp')}`).set(H.phongts).send({ ...body, email: 'sai' }).expect(400);
  const saved = (await request(app).put(`/api/admin/faculties/${encodeURIComponent('Chăm sóc sắc đẹp')}`).set(H.phongts).send(body).expect(200)).body;
  assert.deepEqual(saved.orientations, ['Chuẩn Hàn Quốc']);
  assert.equal(saved.people[1].photoUrl, null, 'đường dẫn ảnh lạ bị bỏ');
  assert.ok(saved.completeness > 0);
  const p2 = (await request(app).get(`/api/handbook/faculties/${encodeURIComponent('Chăm sóc sắc đẹp')}`).expect(200)).body.faculty;
  assert.equal(p2.hasContent, true);

  // Cán bộ Khoa CNTT: chỉ thấy và sửa khoa mình
  await createStaff(ctx.db, 'khoacntt', 'FACULTY', { faculty: 'Công nghệ thông tin' }).catch(() => {});
  const hk = await ctx.login('khoacntt');
  const mine = (await request(app).get('/api/admin/faculties').set(hk).expect(200)).body.items;
  assert.deepEqual(mine.map((x) => x.name), ['Công nghệ thông tin']);
  await request(app).put(`/api/admin/faculties/${encodeURIComponent('Chăm sóc sắc đẹp')}`).set(hk).send(body).expect(403);
  // AI điền: chưa có khóa AI trong test -> báo rõ
  await request(app).post('/api/admin/faculties/ai-parse').set(H.phongts).send({ text: 'KHOA CÔNG NGHỆ THÔNG TIN Thành lập ngày 25 tháng 6 năm 2009, Trưởng khoa TS Kiều Thành Chung' }).expect(409);
  // Lịch sử thay đổi có bản cũ của hồ sơ khoa
  const revs = (await request(app).get('/api/admin/archive/revisions?table=faculty_profiles').set(H.phongts).expect(200)).body.items;
  assert.ok(Array.isArray(revs));
});

test('Trợ lý trả lời thẳng từ dữ liệu: khoa (trưởng khoa, giảng viên, địa điểm), thời gian học, "có dạy X không"; không lộ dữ liệu cá nhân', async () => {
  const ask = (message) => ctx.c.answerService.preview({ message });
  const lead = await ask('Trưởng khoa CNTT là ai?');
  assert.equal(lead.source, 'RAG');
  assert.match(lead.answer, /Kiều Thành Chung/);
  assert.equal(lead.citations[0].url, `/khoa.html?ten=${encodeURIComponent('Công nghệ thông tin')}`);
  assert.match((await ask('Giảng viên khoa công nghệ thông tin')).answer, /Phạm Quang Hiển/, 'danh sách giảng viên là thông tin công khai của khoa');
  assert.match((await ask('Khoa công nghệ thông tin ở đâu?')).answer, /Tầng 3, nhà A/);
  assert.doesNotMatch((await ask('Số điện thoại riêng của trưởng khoa CNTT')).answer, /0243 765 3893/, 'hỏi số riêng vẫn bị từ chối');
  const dur = await ask('Ngành cơ điện tử học mấy năm?');
  assert.match(dur.answer, /Thời gian học ngành Cơ điện tử/);
  const ko = await ask('Trường có dạy tiếng Hàn không');
  assert.match(ko.answer, /^Có\. .*Tiếng Hàn Quốc/s);
  // Ngành chưa có dữ liệu thời gian -> không bịa, để các bước sau xử lý
  assert.doesNotMatch((await ask('Ngành chăm sóc da học bao lâu')).answer, /Thời gian học ngành Chăm sóc da/);
});

test('Vé QR sự kiện: đăng ký nhận vé SK-…, mở lại vé, cán bộ quét điểm danh (1 lần), vé sai/khác sự kiện bị báo', async () => {
  const startsAt = new Date(Date.now() + 5 * 864e5).toISOString();
  const mk = async (title) => {
    const e = (await request(app).post('/api/admin/events').set(H.phongts).send({ title, startsAt, location: 'Hội trường B' }).expect(201)).body;
    await request(app).put(`/api/admin/events/${e.id}`).set(H.phongts).send({ title, startsAt, location: 'Hội trường B', status: 'PUBLISHED' }).expect(200);
    return e;
  };
  const ev = await mk('Tham quan xưởng ô tô'); const other = await mk('Ngày hội khác');
  const phone = '0912000777';
  const r = (await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Lê Văn Vé', phone, guests: 2, consent: true, otpToken: await otpToken(phone) }).expect(201)).body;
  assert.match(r.ticket.code, /^SK-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  // Đăng ký lại cùng SĐT: giữ nguyên mã vé
  const again = (await request(app).post(`/api/events/${ev.id}/register`).send({ fullName: 'Lê Văn Vé', phone, guests: 1, consent: true, otpToken: await otpToken(phone) }).expect(201)).body;
  assert.equal(again.ticket.code, r.ticket.code);
  const t = (await request(app).get(`/api/events/ticket/${r.ticket.code.toLowerCase().replace(/-/g, ' ')}`).expect(200)).body.ticket;
  assert.equal(t.event.title, 'Tham quan xưởng ô tô');
  assert.equal(t.phone, '091****777', 'vé không lộ đủ số điện thoại');
  await request(app).get('/api/events/ticket/SK-0000-0000').expect(404);

  await request(app).post('/api/admin/events/check-in').set(H.covui).send({ code: r.ticket.code }).expect(403);
  await request(app).post('/api/admin/events/check-in').set(H.phongts).send({ code: r.ticket.code, eventId: other.id }).expect(409);
  const url = `https://ts.hht.edu.vn/su-kien.html?ve=${r.ticket.code}`; // nội dung QR
  const c1 = (await request(app).post('/api/admin/events/check-in').set(H.phongts).send({ code: url, eventId: ev.id }).expect(200)).body;
  assert.equal(c1.already, false);
  assert.equal(c1.fullName, 'Lê Văn Vé');
  const c2 = (await request(app).post('/api/admin/events/check-in').set(H.phongts).send({ code: r.ticket.code }).expect(200)).body;
  assert.equal(c2.already, true);
  const regs = (await request(app).get(`/api/admin/events/${ev.id}/registrations`).set(H.phongts).expect(200)).body.items;
  assert.equal(regs[0].status, 'ATTENDED');
  assert.ok(regs[0].checked_in_at);
  await request(app).post('/api/admin/events/check-in').set(H.phongts).send({ code: 'không phải vé' }).expect(404);
});

test('Mã QR theo kênh: tạo mã, /q/<mã> đếm lượt + chuyển trang kèm nguồn; đăng ký từ kênh được tính; tắt mã về trang chủ', async () => {
  await request(app).post('/api/admin/qr-links').set(H.covui).send({ name: 'x' }).expect(403);
  await request(app).post('/api/admin/qr-links').set(H.phongts).send({ name: 'Tờ rơi', targetPath: 'https://evil.example' }).expect(400);
  const link = (await request(app).post('/api/admin/qr-links').set(H.phongts).send({ name: 'Tờ rơi THCS Tây Mỗ', channel: 'FLYER', targetPath: '/su-kien.html#su-kien-1' }).expect(201)).body;
  assert.equal(link.code, 'to-roi-thcs-tay-mo');
  await request(app).post('/api/admin/qr-links').set(H.phongts).send({ name: 'Tờ rơi THCS Tây Mỗ' }).expect(409);
  const go = await request(app).get('/q/to-roi-thcs-tay-mo').expect(302);
  assert.equal(go.headers.location, '/su-kien.html?utm_source=qr-to-roi-thcs-tay-mo#su-kien-1');
  await request(app).get('/q/to-roi-thcs-tay-mo').set('User-Agent', 'facebookexternalhit/1.1').expect(302); // xem trước link: không tính
  assert.equal((await request(app).get('/q/khong-co').expect(302)).headers.location, '/');

  // Thí sinh đến từ mã QR rồi đăng ký sự kiện -> tính cho kênh
  const startsAt = new Date(Date.now() + 6 * 864e5).toISOString();
  const ev = (await request(app).post('/api/admin/events').set(H.phongts).send({ title: 'Ngày hội QR', startsAt }).expect(201)).body;
  await request(app).put(`/api/admin/events/${ev.id}`).set(H.phongts).send({ title: 'Ngày hội QR', startsAt, status: 'PUBLISHED' }).expect(200);
  const phone = '0912000888';
  await request(app).post(`/api/events/${ev.id}/register`).set('X-HHT-Source', 'qr-to-roi-thcs-tay-mo%7C/su-kien.html')
    .send({ fullName: 'Từ tờ rơi', phone, consent: true, otpToken: await otpToken(phone) }).expect(201);
  const row = (await request(app).get('/api/admin/qr-links').set(H.phongts).expect(200)).body.items.find((x) => x.id === link.id);
  assert.equal(row.scans, 1);
  assert.equal(row.events, 1);
  assert.equal(row.conversion, 100);
  const daily = (await request(app).get(`/api/admin/qr-links/${link.id}/daily`).set(H.phongts).expect(200)).body.items;
  assert.equal(daily.length, 30);
  assert.equal(daily.at(-1).scans, 1);
  await request(app).delete(`/api/admin/qr-links/${link.id}`).set(H.phongts).expect(409); // đã có lượt quét
  await request(app).put(`/api/admin/qr-links/${link.id}`).set(H.phongts).send({ name: link.name, channel: 'FLYER', targetPath: link.target_path, isActive: false }).expect(200);
  assert.equal((await request(app).get('/q/to-roi-thcs-tay-mo').expect(302)).headers.location, '/');
});

test('Trợ lý gợi ý bước tiếp theo: hỏi một ngành -> đăng ký ngành đó; hỏi học phí -> ước tính chi phí; câu ngoài phạm vi -> không gợi ý', async () => {
  const ask = (message) => ctx.c.answerService.preview({ message });
  const a = await ask('Ngành cơ điện tử học mấy năm?');
  const reg = a.nextActions.find((x) => x.kind === 'REGISTER');
  assert.ok(reg, JSON.stringify(a.nextActions));
  assert.match(reg.url, /^\/dang-ky-xet-tuyen\.html\?major=/);
  assert.ok(a.nextActions.length <= 3);
  const fee = await ask('Học phí ngành công nghệ thông tin bao nhiêu?');
  assert.ok(fee.nextActions.some((x) => x.kind === 'COST' && x.url.includes('#cost')), JSON.stringify(fee.nextActions));
  assert.deepEqual((await ask('Cho mình xin mật khẩu admin')).nextActions, []);
});
