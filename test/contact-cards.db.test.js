'use strict';
/** Thẻ cán bộ tư vấn trên trang Liên hệ: chuyển dữ liệu cũ, quyền Phòng TS / cán bộ tự sửa, ảnh. */
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestContext, createStaff } = require('./helpers/testContext');

let ctx; let app; const H = {}; const ids = {};

// Ảnh JPEG/PNG "thật" tối thiểu: chữ ký tệp đúng + phần thân đủ dài (máy chủ chỉ kiểm tra chữ ký + kích thước).
const fakeJpeg = (size = 2000) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 7)]).toString('base64')}`;
const fakePng = () => `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 1)]).toString('base64')}`;

test.before(async () => {
  ctx = await createTestContext(); app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts', 'ADMISSION_OFFICE');
  ids.cothuong = await createStaff(ctx.db, 'cothuong', 'ADVISOR');
  ids.covui = await createStaff(ctx.db, 'covui', 'ADVISOR');
  await createStaff(ctx.db, 'khoacntt', 'FACULTY', { faculty: 'Công nghệ thông tin' });
  for (const u of ['quantri', 'phongts', 'cothuong', 'covui', 'khoacntt']) H[u] = await ctx.login(u);
});
test.after(() => ctx.close());

test('nhóm "Hotline tuyển sinh" cũ được chuyển thành thẻ cán bộ (một lần, không hiện trùng)', async () => {
  const { cards } = (await request(app).get('/api/handbook/contact-cards').expect(200)).body;
  assert.ok(cards.length >= 6);
  const thuong = cards.find((c) => c.fullName === 'Cô Thương');
  assert.equal(thuong.phone, '0986043356');
  assert.equal(thuong.phoneDisplay, '0986 043 356');
  assert.equal(thuong.zaloPhone, '0986043356', 'chưa nhập số Zalo -> dùng số gọi');
  assert.equal(thuong.photoUrl, null);
  const { items } = (await request(app).get('/api/handbook/contacts').expect(200)).body;
  assert.ok(!items.some((i) => i.audience === 'Hotline tuyển sinh'), 'dòng chữ cũ đã ẩn');
  assert.ok(items.some((i) => i.audience === 'Địa chỉ'), 'các nhóm liên hệ khác giữ nguyên');
  // Chạy lại migration không nhân đôi thẻ
  const { runMigrations } = require('../src/migrations/runMigrations');
  await runMigrations(ctx.db, { logger: { info() {}, warn() {}, error() {} } });
  assert.equal((await request(app).get('/api/handbook/contact-cards').expect(200)).body.cards.length, cards.length);
});

test('chỉ Phòng Tuyển sinh và Quản trị quản lý thẻ; gắn tài khoản cho cán bộ tự sửa', async () => {
  await request(app).get('/api/admin/contact-cards').set(H.cothuong).expect(403);
  await request(app).post('/api/admin/contact-cards').set(H.khoacntt).send({ fullName: 'Thầy A' }).expect(403);
  const list = (await request(app).get('/api/admin/contact-cards').set(H.phongts).expect(200)).body;
  assert.ok(list.staff.some((s) => s.username === 'cothuong'));
  const thuong = list.cards.find((c) => c.fullName === 'Cô Thương');
  ids.cardThuong = thuong.id;

  await request(app).put(`/api/admin/contact-cards/${thuong.id}`).set(H.phongts).send({ staffId: ids.cothuong }).expect(200);
  const vui = list.cards.find((c) => c.fullName === 'Cô Vui');
  await request(app).put(`/api/admin/contact-cards/${vui.id}`).set(H.phongts).send({ staffId: ids.cothuong }).expect(409);

  const created = (await request(app).post('/api/admin/contact-cards').set(H.quantri)
    .send({ fullName: 'Cô Hạnh', position: 'Cán bộ tư vấn – Khoa CNTT', phone: '0912 345 678', intro: 'Tư vấn ngành CNTT' }).expect(201)).body.card;
  assert.equal(created.phone, '0912345678');
  assert.ok(created.orderNo > thuong.orderNo, 'thẻ mới xếp cuối');
  await request(app).post('/api/admin/contact-cards').set(H.phongts).send({ fullName: 'X', phone: '123' }).expect(400);
  ids.cardHanh = created.id;
});

test('cán bộ tự sửa thẻ của mình: được sửa nội dung, không tự ẩn/đổi thứ tự/đổi tài khoản', async () => {
  assert.equal((await request(app).get('/api/admin/contact-cards/me').set(H.covui).expect(200)).body.card, null);
  await request(app).put('/api/admin/contact-cards/me').set(H.covui).send({ intro: 'x' }).expect(404);

  const mine = (await request(app).get('/api/admin/contact-cards/me').set(H.cothuong).expect(200)).body.card;
  assert.equal(mine.id, ids.cardThuong);
  const upd = (await request(app).put('/api/admin/contact-cards/me').set(H.cothuong)
    .send({ zaloPhone: '0977 111 222', intro: 'Tư vấn hệ 9+ và trung cấp', position: 'Cán bộ tư vấn', isVisible: false, orderNo: 99, staffId: null }).expect(200)).body.card;
  assert.equal(upd.zaloPhone, '0977111222');
  assert.equal(upd.intro, 'Tư vấn hệ 9+ và trung cấp');
  assert.equal(upd.isVisible, true, 'không tự ẩn được');
  assert.notEqual(upd.orderNo, 99);
  assert.equal(upd.staffId, ids.cothuong);
  await request(app).put('/api/admin/contact-cards/me').set(H.cothuong).send({ fullName: '' }).expect(400);

  const pub = (await request(app).get('/api/handbook/contact-cards').expect(200)).body.cards.find((c) => c.id === ids.cardThuong);
  assert.equal(pub.zaloPhone, '0977111222');
  // Nhật ký ghi lại cán bộ tự sửa
  const { rows } = await ctx.db.query("SELECT payload FROM audit_logs WHERE action = 'CONTACT_CARD_UPDATE' AND target_id = ? ORDER BY id DESC LIMIT 1", [String(ids.cardThuong)]);
  assert.equal(rows[0].payload.self, true);
});

test('ảnh: chỉ nhận JPG/PNG/WebP thật ≤ 512 KB; ảnh công khai theo phiên bản; thẻ ẩn thì ảnh không công khai', async () => {
  const notImage = `data:image/jpeg;base64,${Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64')}`;
  await request(app).put('/api/admin/contact-cards/me/photo').set(H.cothuong).send({ image: notImage }).expect(400);
  await request(app).put('/api/admin/contact-cards/me/photo').set(H.cothuong).send({ image: 'abc' }).expect(400);
  await request(app).put('/api/admin/contact-cards/me/photo').set(H.cothuong).send({ image: fakeJpeg(530 * 1024) }).expect(413);
  await request(app).put('/api/admin/contact-cards/me/photo').set(H.covui).send({ image: fakeJpeg() }).expect(404);

  const card = (await request(app).put('/api/admin/contact-cards/me/photo').set(H.cothuong).send({ image: fakeJpeg() }).expect(200)).body.card;
  assert.ok(card.hasPhoto && card.publicPhotoUrl);
  const pub = (await request(app).get('/api/handbook/contact-cards').expect(200)).body.cards.find((c) => c.id === ids.cardThuong);
  const img = await request(app).get(pub.photoUrl).expect(200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  assert.match(img.headers['cache-control'], /immutable/);
  assert.equal(img.headers['x-content-type-options'], 'nosniff');

  // Phòng TS thay ảnh (PNG) -> URL đổi phiên bản
  const png = (await request(app).put(`/api/admin/contact-cards/${ids.cardThuong}/photo`).set(H.phongts).send({ image: fakePng() }).expect(200)).body.card;
  assert.notEqual(png.publicPhotoUrl, card.publicPhotoUrl);
  assert.equal((await request(app).get(png.publicPhotoUrl).expect(200)).headers['content-type'], 'image/png');

  // Ẩn thẻ: không còn trong danh sách công khai, ảnh công khai 404; chủ thẻ + Phòng TS vẫn xem ảnh qua đường quản trị
  await request(app).put(`/api/admin/contact-cards/${ids.cardThuong}`).set(H.phongts).send({ isVisible: false }).expect(200);
  assert.ok(!(await request(app).get('/api/handbook/contact-cards').expect(200)).body.cards.some((c) => c.id === ids.cardThuong));
  await request(app).get(png.publicPhotoUrl).expect(404);
  await request(app).get(`/api/admin/contact-cards/${ids.cardThuong}/photo`).set(H.cothuong).expect(200);
  await request(app).get(`/api/admin/contact-cards/${ids.cardThuong}/photo`).set(H.phongts).expect(200);
  await request(app).get(`/api/admin/contact-cards/${ids.cardThuong}/photo`).set(H.covui).expect(403);
  await request(app).put(`/api/admin/contact-cards/${ids.cardThuong}`).set(H.phongts).send({ isVisible: true }).expect(200);

  // Xóa ảnh
  const noPhoto = (await request(app).delete('/api/admin/contact-cards/me/photo').set(H.cothuong).expect(200)).body.card;
  assert.equal(noPhoto.hasPhoto, false);
});

test('sắp xếp, xóa thẻ (xóa luôn ảnh), trợ lý đọc số cán bộ tư vấn', async () => {
  await request(app).put(`/api/admin/contact-cards/${ids.cardHanh}/photo`).set(H.phongts).send({ image: fakeJpeg() }).expect(200);
  const { cards } = (await request(app).get('/api/admin/contact-cards').set(H.phongts).expect(200)).body;
  const order = [ids.cardHanh, ...cards.map((c) => c.id).filter((id) => id !== ids.cardHanh)];
  await request(app).put('/api/admin/contact-cards/order').set(H.phongts).send({ ids: order }).expect(200);
  assert.equal((await request(app).get('/api/handbook/contact-cards').expect(200)).body.cards[0].fullName, 'Cô Hạnh');
  await request(app).put('/api/admin/contact-cards/order').set(H.cothuong).send({ ids: order }).expect(403);

  const chunks = await ctx.c.liveKnowledge.search({ tokens: ['hanh', 'tu', 'van'], kbVersion: `t-${Date.now()}` });
  assert.ok(chunks.some((ch) => /Cô Hạnh: 0912 345 678/.test(ch.content)), 'trợ lý biết số cán bộ tư vấn mới');

  await request(app).delete(`/api/admin/contact-cards/${ids.cardHanh}`).set(H.phongts).expect(200);
  const { rows } = await ctx.db.query('SELECT count(*)::int AS n FROM contact_card_photos WHERE card_id = ?', [ids.cardHanh]);
  assert.equal(rows[0].n, 0);
  await request(app).delete(`/api/admin/contact-cards/${ids.cardHanh}`).set(H.phongts).expect(404);
});
