'use strict';
/**
 * 12/2026 (đợt 2): lỗi Phòng Tuyển sinh báo trong PM_web.xlsx + Nhập liệu AI + sơ đồ lộ trình theo mốc tuổi.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const ExcelJS = require('exceljs');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { runMigrations } = require('../src/migrations/runMigrations');
const { createImportService, parseMoney, parseLevels, detectTable } = require('../src/services/importService');

let ctx; let app; const H = {};
const silent = { info() {}, warn() {}, error() {} };

test.before(async () => {
  ctx = await createTestContext(); app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts', 'ADMISSION_OFFICE');
  await createStaff(ctx.db, 'covui', 'ADVISOR');
  for (const u of ['quantri', 'phongts', 'covui']) H[u] = await ctx.login(u);
});
test.after(() => ctx.close());

const major = async (code) => (await request(app).get('/api/admin/catalog/majors').set(H.phongts).expect(200)).body.majors.find((m) => m.code === code);

test('PM_web: xóa được ghi chú nội bộ; đổi mã ngành (lịch hẹn, kinh phí đi theo); thêm ngành trùng mã báo rõ ngành nào', async () => {
  const m = (await request(app).get('/api/admin/catalog/majors').set(H.phongts).expect(200)).body.majors.find((x) => x.name.includes('Tiếng Trung'));
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ internalNote: 'Ghi chú cũ' }).expect(200);
  assert.equal((await major(m.code)).internal_note, 'Ghi chú cũ');
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ internalNote: '' }).expect(200);
  assert.equal((await major(m.code)).internal_note, null, 'ô ghi chú để trống = xóa');

  const dup = await request(app).post('/api/admin/catalog/majors').set(H.phongts).send({ code: m.code, name: 'Tiếng Anh', faculty: m.faculty, levels: ['CAO_DANG'] }).expect(409);
  assert.match(dup.body.error, /Tiếng Trung/);

  await ctx.db.query("INSERT INTO enrollment_fee_items (major_code, kind, title, amount, admission_year) VALUES (?, 'FEE', 'Học liệu tiếng Trung', 200000, ?)", [m.code, ctx.c.configService.get('CURRENT_ADMISSION_YEAR')]);
  await ctx.db.query("INSERT INTO admission_items (item_key, kind, title, audience, major_code, admission_year) VALUES ('TEST:LIEN_HE_KHOA', 'CONTACT', 'Khoa Ngoại ngữ', 'ALL', ?, ?)", [m.code, ctx.c.configService.get('CURRENT_ADMISSION_YEAR')]);
  const renamed = (await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ newCode: '5220206', occupationCode: '5220206' }).expect(200)).body.major;
  assert.equal(renamed.code, '5220206');
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM enrollment_fee_items WHERE major_code = ?', ['5220206'])).rows[0].n, 1);
  assert.equal((await ctx.db.query('SELECT count(*)::int AS n FROM admission_items WHERE major_code = ?', ['5220206'])).rows[0].n, 1);
  assert.ok((await ctx.db.query('SELECT count(*)::int AS n FROM major_programs WHERE major_code = ?', ['5220206'])).rows[0].n > 0);
  // Giờ thêm được ngành mới dùng lại mã cũ
  await request(app).post('/api/admin/catalog/majors').set(H.phongts).send({ code: m.code, name: 'Tiếng Anh thương mại', faculty: m.faculty, levels: ['CAO_DANG'] }).expect(201);
  // Đổi sang mã đang có -> báo trùng
  const clash = await request(app).put('/api/admin/catalog/majors/5220206').set(H.phongts).send({ newCode: m.code }).expect(409);
  assert.match(clash.body.error, /Tiếng Anh thương mại/);
  // Khởi động lại: dữ liệu mẫu không chèn lại ngành đã đổi mã
  await runMigrations(ctx.db, { logger: silent });
  const { rows } = await ctx.db.query("SELECT code FROM majors WHERE name LIKE 'Tiếng Trung%'");
  assert.deepEqual(rows.map((r) => r.code), ['5220206']);
});

test('PM_web: hỗ trợ học phí theo hệ (CĐ giảm, Liên thông không); có hệ Cao đẳng liên thông, Trung học nghề và đối tượng hồ sơ tương ứng; Cơ điện tử thuộc khoa Điện', async () => {
  const meta = (await request(app).get('/api/meta').expect(200)).body;
  const codes = meta.levelList.map((l) => l.code);
  assert.ok(codes.includes('CAO_DANG_LIEN_THONG'));
  assert.ok(codes.includes('TRUNG_HOC_NGHE'));
  assert.ok(meta.audiences.LIEN_THONG && meta.audiences.TRUNG_HOC_NGHE);
  await request(app).get('/api/handbook/checklist?audience=LIEN_THONG').expect(200);
  assert.equal((await major('6520263')).faculty, 'Kỹ thuật Điện – Điện tử');

  const m = (await request(app).get('/api/admin/catalog/majors').set(H.phongts).expect(200)).body.majors.find((x) => x.levels.includes('CAO_DANG'));
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ stateSupport: '70%', supportLevels: ['CAO_DANG'] }).expect(200);
  const pub = (await request(app).get(`/api/handbook/majors/${m.code}`).expect(200)).body.major;
  assert.deepEqual(pub.support_levels, ['CAO_DANG']);
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ supportLevels: ['KHONG_CO'] }).expect(400);
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ supportLevels: [] }).expect(200);
  assert.deepEqual((await major(m.code)).support_levels, []);
});

test('Lộ trình: mốc theo năm của từng hệ lưu được, kiểm tra hợp lệ, trả về trang công khai', async () => {
  const rm = (await request(app).get('/api/handbook/roadmap').expect(200)).body;
  const nine = rm.levels.find((l) => l.code === 'HE_9_PLUS');
  assert.deepEqual(nine.roadmapSteps.map((s) => s.years), [2, 3, 4, 5]);
  await request(app).put('/api/admin/catalog/levels/TRUNG_CAP').set(H.phongts).send({ roadmapSteps: [{ years: 2, text: 'Nhận bằng Trung cấp' }, { years: 1.5, text: 'Thực tập doanh nghiệp' }] }).expect(200);
  const tc = (await request(app).get('/api/handbook/roadmap').expect(200)).body.levels.find((l) => l.code === 'TRUNG_CAP');
  assert.deepEqual(tc.roadmapSteps.map((s) => s.years), [1.5, 2], 'sắp theo năm');
  await request(app).put('/api/admin/catalog/levels/TRUNG_CAP').set(H.phongts).send({ roadmapSteps: [{ years: 0, text: 'x' }] }).expect(400);
});

test('Đọc số tiền / hệ / nhận dạng bảng', () => {
  assert.deepEqual(parseMoney('2,1 - 2,5 triệu').values, [2100000, 2500000]);
  assert.deepEqual(parseMoney('350.000').values, [350000]);
  assert.ok(parseMoney('abc').error);
  assert.deepEqual(parseLevels('TC, CĐ').values, ['TRUNG_CAP', 'CAO_DANG']);
  const t = detectTable([['DANH SÁCH'], ['Mã ngành', 'Tên ngành', 'Khoa', 'Hệ', 'Học phí/tháng']]);
  assert.equal(t.kind, 'MAJOR'); assert.equal(t.headerRow, 1);
});

async function xlsxBuffer() {
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet('Học phí 2027');
  a.addRow(['DANH SÁCH HỌC PHÍ NĂM HỌC 2027–2028']);
  a.addRow(['Mã ngành', 'Tên ngành', 'Khoa', 'Hệ', 'Học phí/tháng', 'Nhà nước hỗ trợ']);
  a.addRow(['6520263', 'Cơ điện tử', 'Kỹ thuật điện điện tử', 'TC, CĐ', '2,1 - 2,5 triệu', '70%']);
  a.addRow(['', 'Logistics và chuỗi cung ứng', 'Kinh tế – Du lịch', 'CĐ', '2.200.000', '']);
  const b = wb.addWorksheet('Kinh phí');
  b.addRow(['Loại khoản', 'Tên khoản', 'Số tiền', 'Ngành', 'Điều kiện']);
  b.addRow(['Khoản thu khác', 'Đồng phục', '350.000', '', '']);
  b.addRow(['Khoản thu khác', 'Bảo hiểm y tế', 'abc', '', '']);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

test('Nhập liệu AI: tải Excel -> nhận bảng, ghép cột, xem trước thêm mới/cập nhật/lỗi; sửa dòng lỗi; nạp; chỉ Phòng TS/Quản trị', async () => {
  await request(app).get('/api/admin/import').set(H.covui).expect(403);
  const created = (await request(app).post('/api/admin/import/file').set(H.phongts).attach('file', await xlsxBuffer(), 'mau-nhap-lieu.xlsx').expect(201)).body;
  const id = created.batch.id;
  assert.equal(created.batch.tables[0].kind, 'MAJOR');
  assert.equal(created.batch.tables[0].headerRow, 1);
  assert.equal(created.batch.tables[1].kind, 'FEE');
  const byTitle = (d, t) => d.rows.find((r) => r.title.includes(t));
  const co = byTitle(created, 'Cơ điện tử');
  assert.equal(co.action, 'UPDATE');
  assert.ok(co.fields.find((f) => f.key === 'tuitionMin' && f.old !== undefined));
  const lg = byTitle(created, 'Logistics');
  assert.equal(lg.action, 'CREATE');
  assert.ok(lg.fields.find((f) => f.key === 'code' && f.guess), 'mã tự sinh tô vàng');
  const bh = byTitle(created, 'Bảo hiểm y tế');
  assert.equal(bh.action, 'ERROR'); assert.equal(bh.selected, false);
  assert.equal(created.summary.selected, 3);
  // Chưa nạp: dữ liệu thật chưa đổi
  assert.notEqual((await major('6520263')).tuition_per_month_min, 2100000);

  const fixed = (await request(app).put(`/api/admin/import/${id}/rows`).set(H.phongts).send({ key: bh.key, edits: { ...bh.raw, amount: '620.000' } }).expect(200)).body;
  assert.equal(byTitle(fixed, 'Bảo hiểm y tế').action, 'CREATE');
  // Đổi cách ghép: bỏ cột hỗ trợ của bảng ngành
  const remap = (await request(app).put(`/api/admin/import/${id}/tables/0`).set(H.phongts).send({ headerRow: 1, mapping: { 0: 'code', 1: 'name', 2: 'faculty', 3: 'levels', 4: 'tuition' }, globals: { duration: 'Khoảng 3 năm' } }).expect(200)).body;
  assert.ok(!byTitle(remap, 'Cơ điện tử').fields.some((f) => f.key === 'stateSupport'));
  await request(app).put(`/api/admin/import/${id}/tables/0`).set(H.phongts).send({ mapping: { 0: 'code', 1: 'code' } }).expect(400);

  const applied = (await request(app).post(`/api/admin/import/${id}/apply`).set(H.phongts).send({}).expect(200)).body;
  assert.equal(applied.failed, 0); assert.equal(applied.ok, 4);
  const co2 = await major('6520263');
  assert.equal(co2.tuition_per_month_min, 2100000); assert.equal(co2.tuition_per_month_max, 2500000);
  assert.deepEqual(co2.levels, ['TRUNG_CAP', 'CAO_DANG']);
  assert.ok(await major('LOGISTICS_VA_CHUOI_CUNG_UNG'));
  const fee = (await ctx.db.query("SELECT amount FROM enrollment_fee_items WHERE title = 'Bảo hiểm y tế'")).rows[0];
  assert.equal(Number(fee.amount), 620000);
  assert.equal(applied.batch.status, 'APPLIED');
  assert.equal(applied.summary.APPLIED, 4);
  // Nạp lại: không còn dòng chọn
  await request(app).post(`/api/admin/import/${id}/apply`).set(H.phongts).send({}).expect(400);
  // So lại: dòng đã nạp giữ trạng thái Đã nạp
  const again = (await request(app).get(`/api/admin/import/${id}`).set(H.phongts).expect(200)).body;
  assert.equal(byTitle(again, 'Cơ điện tử').action, 'APPLIED');
  const audit = (await ctx.db.query("SELECT action FROM audit_logs WHERE target_type = 'IMPORT' ORDER BY id")).rows.map((r) => r.action);
  assert.deepEqual(audit, ['IMPORT_CREATE', 'IMPORT_APPLY']);
});

test('Nhập liệu AI: dán bảng hỏi đáp -> FAQ nháp; yêu cầu bằng lời không có AI -> báo cần khóa AI', async () => {
  const d = (await request(app).post('/api/admin/import/paste').set(H.phongts).send({ text: 'Câu hỏi\tTrả lời\nXe buýt nào đi tới cơ sở 3 của Trường?\tCó, ký túc xá ngay trong khuôn viên.' }).expect(201)).body;
  assert.equal(d.batch.tables[0].kind, 'FAQ');
  assert.equal(d.rows[0].action, 'CREATE');
  await request(app).post(`/api/admin/import/${d.batch.id}/apply`).set(H.phongts).send({}).expect(200);
  const faq = (await ctx.db.query("SELECT status FROM faq_entries WHERE question = 'Xe buýt nào đi tới cơ sở 3 của Trường?'")).rows[0];
  assert.equal(faq.status, 'DRAFT');
  await request(app).post('/api/admin/import/command').set(H.phongts).send({ text: 'Chuyển ngành Cơ điện tử sang khoa Cơ khí' }).expect(409);
  const del = await request(app).delete(`/api/admin/import/${d.batch.id}`).set(H.phongts).expect(200);
  assert.equal(del.body.ok, true);
  assert.ok(!(await request(app).get('/api/admin/import').set(H.phongts).expect(200)).body.items.some((b) => b.id === d.batch.id));
});

test('Nhập liệu AI: yêu cầu bằng lời (AI giả) -> dòng thay đổi để duyệt, chưa ghi dữ liệu', async () => {
  const calls = [];
  const llm = { available: () => true, generate: async (o) => { calls.push(o); return { text: JSON.stringify({ kind: 'MAJOR', rows: [{ code: '6520263', faculty: 'Công nghệ Cơ khí' }], note: 'Chuyển khoa' }) }; } };
  const svc = createImportService({ db: ctx.db, configService: ctx.c.configService, llm, feeService: ctx.c.feeService, faqService: ctx.c.faqService, logger: silent });
  const actor = { id: (await ctx.db.query("SELECT id FROM staff WHERE username = 'phongts'")).rows[0].id };
  const d = await svc.createFromCommand({ text: 'Chuyển ngành Cơ điện tử về khoa Công nghệ Cơ khí', actor });
  assert.match(calls[0].prompt, /6520263\|Cơ điện tử/);
  assert.equal(d.batch.source, 'COMMAND');
  const r = d.rows[0];
  assert.equal(r.action, 'UPDATE');
  assert.deepEqual(r.fields.find((f) => f.key === 'faculty'), { key: 'faculty', label: 'Khoa', value: 'Công nghệ Cơ khí', old: 'Kỹ thuật Điện – Điện tử', guess: undefined });
  assert.equal((await major('6520263')).faculty, 'Kỹ thuật Điện – Điện tử', 'chưa bấm Nạp thì chưa đổi');
});

test('Thẻ liên hệ: chỉ gắn được tài khoản Phòng Tuyển sinh / Cán bộ tư vấn; danh sách chỉ hiện các tài khoản đó', async () => {
  await createStaff(ctx.db, 'lanhdao2', 'LEADER');
  const { cards, staff } = (await request(app).get('/api/admin/contact-cards').set(H.phongts).expect(200)).body;
  assert.ok(staff.length > 0);
  assert.ok(staff.every((s) => ['ADVISOR', 'ADMISSION_OFFICE'].includes(s.role) || s.cardId), 'không hiện Lãnh đạo/Quản trị chưa gắn thẻ');
  assert.ok(!staff.some((s) => s.username === 'lanhdao2' || s.username === 'quantri'));
  const leaderId = (await ctx.db.query("SELECT id FROM staff WHERE username = 'lanhdao2'")).rows[0].id;
  const r = await request(app).put(`/api/admin/contact-cards/${cards[0].id}`).set(H.phongts).send({ staffId: Number(leaderId) }).expect(400);
  assert.match(r.body.error, /Phòng Tuyển sinh hoặc Cán bộ tư vấn/);
  const advisorId = (await ctx.db.query("SELECT id FROM staff WHERE username = 'covui'")).rows[0].id;
  await request(app).put(`/api/admin/contact-cards/${cards[0].id}`).set(H.phongts).send({ staffId: Number(advisorId) }).expect(200);
});

test('Bố cục sơ đồ lộ trình: lưu khoảng cách + vị trí kéo thả, trả về trang công khai, chặn giá trị lạ', async () => {
  const layout = { rowGap: 60, colGap: 30, nodeWidth: 250, offsets: { THCS: { HE_9_PLUS: { x: -40, y: 12 }, UNI: { x: 0, y: -20 } } } };
  await request(app).put('/api/admin/catalog/levels/roadmap-layout').set(H.covui).send({ layout }).expect(403);
  const saved = (await request(app).put('/api/admin/catalog/levels/roadmap-layout').set(H.phongts).send({ layout }).expect(200)).body.layout;
  assert.deepEqual(saved, layout);
  assert.deepEqual((await request(app).get('/api/handbook/roadmap').expect(200)).body.layout, layout);
  await request(app).put('/api/admin/catalog/levels/roadmap-layout').set(H.phongts).send({ layout: { rowGap: 5000 } }).expect(400);
  await request(app).put('/api/admin/catalog/levels/roadmap-layout').set(H.phongts).send({ layout: { offsets: { THCS: { 'x;drop': { x: 1, y: 1 } } } } }).expect(400);
  await request(app).put('/api/admin/catalog/levels/roadmap-layout').set(H.phongts).send({ layout: { offsets: { THCS: { HE_9_PLUS: { x: 5000, y: 0 } } } } }).expect(400);
});
