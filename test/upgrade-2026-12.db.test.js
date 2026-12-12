'use strict';
/**
 * Nâng cấp 12/2026: nội dung trang sửa được, tin tức, ảnh, giới thiệu chi tiết ngành, lộ trình học tập,
 * khảo sát gợi ý ngành 2 tầng, tư vấn với cán bộ (chọn cán bộ, giới hạn số người, san sẻ tải), báo cáo lãnh đạo,
 * cấu hình API Zalo OA trên trang quản trị.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createTestContext, createStaff } = require('./helpers/testContext');
const { pickAdvisor } = require('../src/services/consultService');
const { scoreSurvey } = require('../src/services/surveyService');
const { mergeSurvey } = require('../src/services/siteContentService');

let ctx; let app; const H = {}; const ids = {};
const fakeJpeg = (size = 3000) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size, 9)]).toString('base64')}`;

test.before(async () => {
  ctx = await createTestContext(); app = ctx.app;
  await createStaff(ctx.db, 'quantri', 'SUPER_ADMIN');
  await createStaff(ctx.db, 'phongts', 'ADMISSION_OFFICE');
  await createStaff(ctx.db, 'lanhdao', 'LEADER');
  ids.covui = await createStaff(ctx.db, 'covui', 'ADVISOR');
  await createStaff(ctx.db, 'khoacntt', 'FACULTY', { faculty: 'Công nghệ thông tin' });
  for (const u of ['quantri', 'phongts', 'lanhdao', 'covui', 'khoacntt']) H[u] = await ctx.login(u);
});
test.after(() => ctx.close());

test('Nội dung trang: mặc định có trong /api/meta; Phòng TS sửa -> trang thấy ngay; để trống = về mặc định; Lãnh đạo không sửa được', async () => {
  const meta = (await request(app).get('/api/meta').expect(200)).body;
  assert.equal(meta.content['home.hero.title'], 'Thông tin tuyển sinh Trường Cao đẳng Công nghệ cao Hà Nội');
  assert.ok(!Object.keys(meta.content).some((k) => k.startsWith('thanh-vien')), 'trang Giới thiệu không nằm trong nội dung sửa được');
  await request(app).put('/api/admin/site-content').set(H.lanhdao).send({ entries: { 'home.hero.title': 'X' } }).expect(403);
  await request(app).put('/api/admin/site-content').set(H.phongts).send({ entries: { 'home.hero.title': 'Tuyển sinh 2027 – HHT', 'nganh.title': 'Các ngành tuyển sinh' } }).expect(200);
  let m = (await request(app).get('/api/meta').expect(200)).body;
  assert.equal(m.content['home.hero.title'], 'Tuyển sinh 2027 – HHT');
  assert.equal(m.content['nganh.title'], 'Các ngành tuyển sinh');
  assert.ok(!('nav.news' in m.content), 'menu cố định, không còn trong nội dung sửa được');
  await request(app).put('/api/admin/site-content').set(H.phongts).send({ entries: { 'khong.co': 'x' } }).expect(400);
  await request(app).put('/api/admin/site-content').set(H.phongts).send({ entries: { 'home.paths': 'Thẻ lỗi | mô tả | javascript:alert(1)' } }).expect(400);
  await request(app).put('/api/admin/site-content').set(H.phongts).send({ entries: { 'home.hero.title': '' } }).expect(200);
  m = (await request(app).get('/api/meta').expect(200)).body;
  assert.equal(m.content['home.hero.title'], 'Thông tin tuyển sinh Trường Cao đẳng Công nghệ cao Hà Nội');
  const list = (await request(app).get('/api/admin/site-content').set(H.phongts).expect(200)).body;
  assert.ok(list.items.find((i) => i.key === 'nganh.title').customized);
});

test('Ảnh: chỉ nhận ảnh thật ≤ 800 KB, phục vụ công khai với cache dài', async () => {
  await request(app).post('/api/admin/media').set(H.lanhdao).send({ dataUrl: fakeJpeg() }).expect(403);
  await request(app).post('/api/admin/media').set(H.phongts).send({ dataUrl: 'data:image/jpeg;base64,PHN2Zz4=' }).expect(400);
  const big = await request(app).post('/api/admin/media').set(H.phongts).send({ dataUrl: fakeJpeg(850 * 1024) });
  assert.ok([413].includes(big.status), `ảnh quá lớn bị từ chối (${big.status})`);
  const up = (await request(app).post('/api/admin/media').set(H.khoacntt).send({ dataUrl: fakeJpeg(), purpose: 'MAJOR' }).expect(201)).body;
  ids.media = up.id;
  const img = await request(app).get(up.url).expect(200);
  assert.equal(img.headers['content-type'], 'image/jpeg');
  assert.match(img.headers['cache-control'], /immutable/);
  const up2 = (await request(app).post('/api/admin/media').set(H.phongts).send({ dataUrl: fakeJpeg(1000) }).expect(201)).body;
  ids.media2 = up2.id;
});

test('Giới thiệu chi tiết ngành: Phòng TS sửa điểm nổi bật, việc làm, ảnh…; trang chi tiết trả URL ảnh; bỏ dòng "tham khảo"', async () => {
  const { majors } = (await request(app).get('/api/admin/catalog/majors').set(H.phongts).expect(200)).body;
  const m = majors.find((x) => x.faculty === 'Công nghệ thông tin') || majors[0];
  ids.major = m.code;
  const prog = (await request(app).get(`/api/handbook/majors/${m.code}`).expect(200)).body.major.programs;
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ gallery: [{ id: 999999 }] }).expect(400);
  const r = await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({
    description: 'Ngành đào tạo kỹ thuật viên chuyên nghiệp.', highlights: 'Thực hành 70%\nDoanh nghiệp đặt hàng', careerPaths: ['Kỹ thuật viên', 'Tự mở cửa hàng'],
    skills: 'Sửa chữa\nGiao tiếp', curriculum: 'Kỳ 1: Cơ sở ngành\nKỳ 2: Chuyên ngành', facilities: 'Xưởng thực hành hiện đại',
    salaryMin: 7000000, salaryMax: 12000000, jobPlacement: true, placementNote: 'Cam kết giới thiệu việc làm', trainingForms: ['FULLTIME', 'WORK_STUDY'],
    coverMediaId: ids.media, gallery: [{ id: ids.media, caption: 'Xưởng' }, { id: ids.media2, caption: 'Lớp học' }],
    programs: prog.map((p) => ({ level: p.level, quotaCs1: p.quota_cs1, duration: p.duration, methods: p.methods, studyContent: `Nội dung học ${p.level}` })),
  }).expect(200);
  assert.equal(r.body.major.job_placement, true);
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ salaryMin: 9000000, salaryMax: 8000000 }).expect(400);
  const d = (await request(app).get(`/api/handbook/majors/${m.code}`).expect(200)).body.major;
  assert.deepEqual(d.highlights, ['Thực hành 70%', 'Doanh nghiệp đặt hàng']);
  assert.deepEqual(d.career_paths, ['Kỹ thuật viên', 'Tự mở cửa hàng']);
  assert.equal(d.profile_is_sample, false, 'cán bộ đã hoàn thiện mô tả -> không còn ghi chú tham khảo');
  assert.equal(d.cover_url, `/api/media/${ids.media}`);
  assert.equal(d.gallery.length, 2);
  assert.equal(d.gallery[1].caption, 'Lớp học');
  assert.ok(d.programs.every((p) => p.study_content && p.study_content.startsWith('Nội dung học')));
  // Khoa khác không sửa được ngành này
  const other = majors.find((x) => x.faculty !== 'Công nghệ thông tin');
  if (other) await request(app).put(`/api/admin/catalog/majors/${other.code}`).set(H.khoacntt).send({ highlights: ['x'] }).expect(403);
});

test('Lộ trình học tập: hệ có hệ học tiếp, ngành có thời gian và nội dung học từng hệ, nghề nghiệp', async () => {
  const r = (await request(app).get(`/api/handbook/roadmap?major=${ids.major}`).expect(200)).body;
  const tc = r.levels.find((l) => l.code === 'TRUNG_CAP');
  assert.deepEqual(tc.nextLevels, ['CAO_DANG']);
  assert.ok(r.levels.find((l) => l.code === 'SO_CAP').nextLevels.includes('TRUNG_CAP'));
  assert.equal(r.major.code, ids.major);
  assert.ok(r.major.careerPaths.includes('Kỹ thuật viên'));
  assert.ok(r.major.programs.length >= 1);
  assert.ok(r.majors.length > 10);
  // Phòng TS sửa hệ học tiếp ở danh mục hệ
  await request(app).put('/api/admin/catalog/levels/HE_9_PLUS').set(H.phongts).send({ nextLevels: ['CAO_DANG'] }).expect(200);
  const r2 = (await request(app).get('/api/handbook/roadmap').expect(200)).body;
  assert.deepEqual(r2.levels.find((l) => l.code === 'HE_9_PLUS').nextLevels, ['CAO_DANG']);
  await request(app).get('/api/handbook/roadmap?major=khong-co').expect(404);
});

test('Khảo sát 2 tầng: bảng hỏi có lĩnh vực theo khoa, hệ theo trình độ; tầng 1 định hướng, tầng 2 lọc đúng hệ', async () => {
  const q = (await request(app).get('/api/recommend/survey').expect(200)).body;
  assert.equal(q.tier1.questions.length, 5);
  assert.equal(q.tier2.questions.length, 5);
  const interests = q.tier1.questions.find((x) => x.id === 'interests');
  assert.ok(interests.options.some((o) => o.value === 'Công nghệ thông tin'));
  assert.ok(q.tier2.questions.find((x) => x.id === 'level').options.some((o) => o.value === 'TRUNG_CAP'));
  const base = { education: 'THCS', subjects: ['TIN_HOC', 'TOAN'], interests: ['Công nghệ thông tin'], workStyles: ['OFFICE'], priority: 'JOB' };
  const s1 = (await request(app).post('/api/recommend/survey').send({ stage: 1, answers: base }).expect(200)).body;
  assert.ok(s1.results.length >= 3);
  assert.equal(s1.results[0].faculty, 'Công nghệ thông tin', 'ngành thuộc lĩnh vực quan tâm lên đầu');
  assert.ok(s1.results.every((r) => r.levels.every((l) => ['HE_9_PLUS', 'TRUNG_CAP', 'SO_CAP'].includes(l))), 'lớp 9 không được gợi ý hệ Cao đẳng');
  await request(app).post('/api/recommend/survey').send({ stage: 2, answers: { ...base, level: 'CAO_DANG' } }).expect(400);
  const s2 = (await request(app).post('/api/recommend/survey').send({ stage: 2, answers: { ...base, level: 'TRUNG_CAP', trainingForm: 'FULLTIME', placement: 'YES', income: '7_10', consultTopics: ['FEE'] } }).expect(200)).body;
  assert.ok(s2.results.length >= 1 && s2.results.length <= 3);
  assert.ok(s2.results.every((r) => r.levels.length === 1 && r.levels[0] === 'TRUNG_CAP'));
  await request(app).post('/api/recommend/survey').send({ stage: 1, answers: { subjects: [] } }).expect(400);
  const { rows } = await ctx.db.query("SELECT answers FROM recommendation_sessions WHERE answers->>'survey' = 'true'");
  assert.equal(rows.length, 2);
});

test('Khảo sát: Phòng TS sửa chữ câu hỏi/nhãn, ẩn lựa chọn, thêm nội dung tư vấn; không đổi được mã chấm điểm', async () => {
  const cur = (await request(app).get('/api/admin/survey').set(H.phongts).expect(200)).body.survey;
  const t1 = cur.tier1.questions.find((x) => x.id === 'priority');
  t1.text = 'Điều gì quan trọng nhất với em?';
  t1.options.find((o) => o.value === 'INCOME').active = false;
  t1.options.push({ value: 'HACK', label: 'Mã lạ' });
  const topics = cur.tier2.questions.find((x) => x.id === 'consultTopics');
  topics.options.push({ value: 'C_DONG_PHUC', label: 'Đồng phục', question: 'Đồng phục bao nhiêu tiền?' });
  cur.tier1.questions.find((x) => x.id === 'interests').options = [{ value: 'Công nghệ thông tin', label: 'Máy tính – CNTT' }];
  await request(app).put('/api/admin/survey').set(H.lanhdao).send({ survey: cur }).expect(403);
  await request(app).put('/api/admin/survey').set(H.phongts).send({ survey: cur }).expect(200);
  const q = (await request(app).get('/api/recommend/survey').expect(200)).body;
  const p = q.tier1.questions.find((x) => x.id === 'priority');
  assert.equal(p.text, 'Điều gì quan trọng nhất với em?');
  assert.ok(!p.options.some((o) => o.value === 'INCOME' || o.value === 'HACK'));
  assert.equal(q.tier1.questions.find((x) => x.id === 'interests').options.find((o) => o.value === 'Công nghệ thông tin').label, 'Máy tính – CNTT');
  assert.equal(q.topicQuestions.C_DONG_PHUC, 'Đồng phục bao nhiêu tiền?');
  await request(app).delete('/api/admin/survey').set(H.phongts).expect(200);
  assert.ok((await request(app).get('/api/recommend/survey').expect(200)).body.tier1.questions.find((x) => x.id === 'priority').options.some((o) => o.value === 'INCOME'));
  // hàm ghép bảng hỏi bỏ qua dữ liệu rác
  assert.equal(mergeSurvey({ tier1: 'x' }).tier1.questions.length, 5);
});

test('Hàm chọn cán bộ: đúng hệ, đủ người thì san sẻ cho người cùng hệ ít việc nhất, không ai rảnh thì xếp hàng', () => {
  const cards = [
    { id: 1, full_name: 'Cô A', consult_capacity: 2, consult_share: true, consult_levels: ['TRUNG_CAP'] },
    { id: 2, full_name: 'Cô B', consult_capacity: 4, consult_share: true, consult_levels: ['TRUNG_CAP', 'CAO_DANG'] },
    { id: 3, full_name: 'Thầy C', consult_capacity: 3, consult_share: false, consult_levels: [] },
  ];
  const loads = new Map([[1, 2], [2, 1], [3, 0]]);
  assert.equal(pickAdvisor(cards, new Map(), { cardId: 1, level: 'TRUNG_CAP' }).card.id, 1);
  const r = pickAdvisor(cards, loads, { cardId: 1, level: 'TRUNG_CAP' });
  assert.equal(r.reassigned, true);
  assert.equal(r.card.id, 3, 'thầy C (mọi hệ, 0/3) ít việc nhất');
  assert.equal(pickAdvisor(cards, loads, { cardId: 1, level: 'TRUNG_CAP', autoBalance: false }).queued, true);
  assert.throws(() => pickAdvisor(cards, loads, { cardId: 1, level: 'CAO_DANG' }), /không tư vấn hệ/);
  assert.equal(pickAdvisor(cards, loads, { level: 'CAO_DANG' }).card.id, 3);
  const full = new Map([[1, 2], [2, 4], [3, 3]]);
  const q = pickAdvisor(cards, full, { level: 'TRUNG_CAP' });
  assert.equal(q.queued, true);
});

test('Tư vấn với cán bộ: chọn cô/thầy, đủ người tự san sẻ, cán bộ thấy yêu cầu của mình, Phòng TS san sẻ bớt', async () => {
  const { cards } = (await request(app).get('/api/admin/contact-cards').set(H.phongts).expect(200)).body;
  const [a, b] = cards;
  // Gắn tài khoản cô Vui cho thẻ a
  await request(app).put(`/api/admin/contact-cards/${a.id}`).set(H.phongts).send({ staffId: ids.covui }).expect(200);
  await request(app).put(`/api/admin/consult/advisors/${a.id}`).set(H.covui).send({ consultCapacity: 1 }).expect(403);
  await request(app).put(`/api/admin/consult/advisors/${a.id}`).set(H.phongts).send({ consultCapacity: 1, consultLevels: ['TRUNG_CAP'], consultShare: true }).expect(200);
  await request(app).put(`/api/admin/consult/advisors/${b.id}`).set(H.phongts).send({ consultCapacity: 5, consultLevels: ['TRUNG_CAP', 'CAO_DANG'] }).expect(200);
  for (const c of cards.slice(2)) await request(app).put(`/api/admin/consult/advisors/${c.id}`).set(H.phongts).send({ consultEnabled: false }).expect(200);
  const adv = (await request(app).get('/api/consult/advisors?level=CAO_DANG').expect(200)).body.advisors;
  assert.deepEqual(adv.map((x) => x.id), [b.id], 'chỉ cán bộ tư vấn hệ CĐ');
  const send = (extra) => request(app).post('/api/consult').send({ contactName: 'Nguyễn Văn An', contactPhone: `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, consent: true, level: 'TRUNG_CAP', ...extra });
  await send({ consent: false }).expect(400);
  await send({ contactName: '' }).expect(400);
  await send({ cardId: a.id, level: 'CAO_DANG' }).expect(400);
  const r1 = (await send({ cardId: a.id, question: 'Em muốn hỏi học phí' }).expect(201)).body;
  assert.equal(r1.advisor.id, a.id);
  assert.equal(r1.reassigned, false);
  const r2 = (await send({ cardId: a.id }).expect(201)).body;
  assert.equal(r2.reassigned, true, 'cô a đã đủ 1 người -> san sẻ');
  assert.equal(r2.advisor.id, b.id);
  // Cô Vui (gắn thẻ a) lọc "của tôi" chỉ thấy yêu cầu của mình
  const mine = (await request(app).get('/api/admin/handoffs?mine=1').set(H.covui).expect(200)).body.items;
  assert.deepEqual(mine.map((h) => Number(h.id)), [r1.id]);
  assert.equal(mine[0].status, 'ASSIGNED');
  assert.equal(mine[0].channel, 'CONTACT');
  // Tắt tự san sẻ -> yêu cầu xếp hàng ở cô a; Phòng TS bấm "San sẻ bớt"
  await request(app).put('/api/admin/consult/config').set(H.phongts).send({ autoBalance: false }).expect(200);
  const r3 = (await send({ cardId: a.id }).expect(201)).body;
  assert.equal(r3.queued, true);
  assert.equal(r3.advisor.id, a.id);
  const ov = (await request(app).get('/api/admin/consult').set(H.phongts).expect(200)).body;
  assert.equal(ov.advisors.find((x) => x.id === a.id).load, 2);
  const rb = (await request(app).post('/api/admin/consult/rebalance').set(H.phongts).send({ cardId: a.id }).expect(200)).body;
  assert.equal(rb.moved, 1);
  const ov2 = (await request(app).get('/api/admin/consult').set(H.phongts).expect(200)).body;
  assert.equal(ov2.advisors.find((x) => x.id === a.id).load, 1);
  assert.equal(ov2.advisors.find((x) => x.id === b.id).load, 2);
  // Giao tay
  await request(app).post(`/api/admin/consult/requests/${r1.id}/assign`).set(H.phongts).send({ cardId: b.id }).expect(200);
  await request(app).put('/api/admin/consult/config').set(H.phongts).send({ enabled: false }).expect(200);
  await send({}).expect(403);
  await request(app).put('/api/admin/consult/config').set(H.phongts).send({ enabled: true, autoBalance: true }).expect(200);
});

test('Tin tức: nháp không hiện; đăng thì hiện, đếm lượt xem, ghim lên đầu; trợ lý đọc được tin; Lãnh đạo không đăng được', async () => {
  await request(app).post('/api/admin/news').set(H.lanhdao).send({ title: 'Tin thử nghiệm' }).expect(403);
  await request(app).post('/api/admin/news').set(H.phongts).send({ title: 'Ab' }).expect(400);
  const a = (await request(app).post('/api/admin/news').set(H.phongts).send({ title: 'Thông báo tuyển sinh đợt 2 năm 2027', summary: 'Trường nhận hồ sơ đợt 2.', body: '## Thời gian\n- Từ 01/03 đến 30/04\nXem [website](https://hht.edu.vn)', category: 'THONG_BAO', coverMediaId: ids.media }).expect(201)).body.post;
  assert.equal(a.status, 'DRAFT');
  assert.equal(a.slug, 'thong-bao-tuyen-sinh-dot-2-nam-2027');
  assert.equal((await request(app).get('/api/news').expect(200)).body.total, 0);
  await request(app).get(`/api/news/${a.slug}`).expect(404);
  await request(app).put(`/api/admin/news/${a.id}`).set(H.phongts).send({ status: 'PUBLISHED' }).expect(200);
  const b = (await request(app).post('/api/admin/news').set(H.phongts).send({ title: 'Học bổng cho tân sinh viên khóa mới', status: 'PUBLISHED', category: 'HOC_BONG', isPinned: true }).expect(201)).body.post;
  const dup = (await request(app).post('/api/admin/news').set(H.phongts).send({ title: 'Thông báo tuyển sinh đợt 2 năm 2027' }).expect(201)).body.post;
  assert.equal(dup.slug, 'thong-bao-tuyen-sinh-dot-2-nam-2027-2');
  const list = (await request(app).get('/api/news').expect(200)).body;
  assert.equal(list.total, 2);
  assert.equal(list.items[0].id, b.id, 'tin ghim lên đầu');
  assert.equal((await request(app).get('/api/news?category=THONG_BAO').expect(200)).body.items.length, 1);
  const d = (await request(app).get(`/api/news/${a.slug}`).expect(200)).body.post;
  assert.equal(d.coverUrl, `/api/media/${ids.media}`);
  assert.equal(d.views, 1);
  assert.ok(d.related.some((x) => x.id === b.id));
  const chunks = await ctx.c.liveKnowledge.all('test-news');
  assert.ok(chunks.some((c) => c.heading_path.includes('Thông báo tuyển sinh đợt 2')));
  await request(app).delete(`/api/admin/news/${dup.id}`).set(H.phongts).expect(200);
  const audit = await ctx.db.query("SELECT action FROM audit_logs WHERE target_type = 'NEWS' ORDER BY id");
  assert.ok(audit.rows.some((r) => r.action === 'NEWS_DELETE'));
});

test('Báo cáo lãnh đạo: Lãnh đạo xem được; có so sánh kỳ trước, phễu, chỉ tiêu theo ngành/khoa, cán bộ tư vấn', async () => {
  await request(app).get('/api/admin/reports/leader').set(H.covui).expect(403);
  const r = (await request(app).get('/api/admin/reports/leader').set(H.lanhdao).expect(200)).body;
  assert.ok(r.kpis.consults.value >= 3);
  assert.ok('previous' in r.kpis.booked && 'change' in r.kpis.booked);
  assert.equal(r.funnel.length, 6); // + bước đăng ký xét tuyển trực tuyến
  assert.ok(Array.isArray(r.sources) && 'registered' in r.kpis);
  assert.ok(r.majors.length > 10);
  assert.ok(r.faculties.length > 3);
  assert.ok(r.advisors.length >= 2);
  assert.equal(r.daily.length, r.range.days);
  // Các tab Lãnh đạo dùng đều mở được
  for (const path of ['/api/admin/analytics/summary', '/api/admin/faq', '/api/admin/appointments', '/api/admin/contact-cards/me', '/api/auth/me']) {
    const res = await request(app).get(path).set(H.lanhdao);
    assert.ok([200, 404].includes(res.status), `${path} -> ${res.status}`);
  }
});

test('Cấu hình API Zalo OA trên trang quản trị: App ID, App Secret (mã hóa, không trả về), mẫu tin, cách gửi OTP', async () => {
  await request(app).put('/api/admin/system/zalo/app').set(H.phongts).send({ appId: '123' }).expect(403);
  await request(app).put('/api/admin/system/zalo/app').set(H.quantri).send({ appId: 'abc' }).expect(400);
  const r = (await request(app).put('/api/admin/system/zalo/app').set(H.quantri)
    .send({ appId: '1234567890', appSecret: 'bi-mat-ung-dung-zalo', templateId: '355330', otpParam: 'otp', otpMode: 'ZALO_SMS', devMode: true }).expect(200)).body;
  assert.equal(r.appConfigured, true);
  assert.equal(r.appId, '1234567890');
  assert.equal(r.appSecretSource, 'ADMIN');
  assert.equal(r.templateId, '355330');
  assert.equal(r.otpMode, 'ZALO_SMS');
  assert.ok(!JSON.stringify(r).includes('bi-mat-ung-dung-zalo'), 'không bao giờ trả App Secret');
  const { rows } = await ctx.db.query("SELECT value_enc FROM integration_tokens WHERE name = 'zalo_app_secret'");
  assert.ok(rows[0] && !rows[0].value_enc.includes('bi-mat'), 'App Secret lưu dạng mã hóa');
  assert.equal(ctx.c.configService.get('OTP_MODE'), 'ZALO_SMS');
  const st = (await request(app).get('/api/admin/system/zalo').set(H.quantri).expect(200)).body;
  assert.equal(st.appSecretSource, 'ADMIN');
  const cleared = (await request(app).put('/api/admin/system/zalo/app').set(H.quantri).send({ clearAppSecret: true, otpMode: 'DEMO' }).expect(200)).body;
  assert.equal(cleared.appConfigured, false);
});

test('Sơ đồ lộ trình cấu hình được: đầu vào, học tiếp, liên thông ĐH, thời gian, ghi chú', async () => {
  await request(app).put('/api/admin/catalog/levels/TRUNG_CAP').set(H.lanhdao).send({ universityPath: true }).expect(403);
  await request(app).put('/api/admin/catalog/levels/TRUNG_CAP').set(H.phongts).send({ roadmapNote: 'Học 2 năm, có bằng Trung cấp', roadmapDuration: '2 năm', universityPath: false, nextLevels: ['CAO_DANG'] }).expect(200);
  await request(app).put('/api/admin/catalog/levels/CAO_DANG').set(H.phongts).send({ universityPath: true }).expect(200);
  await request(app).put('/api/admin/catalog/levels/SO_CAP').set(H.phongts).send({ roadmapNote: 'x'.repeat(301) }).expect(400);
  const r = (await request(app).get('/api/handbook/roadmap').expect(200)).body;
  const tc = r.levels.find((l) => l.code === 'TRUNG_CAP');
  assert.equal(tc.roadmapNote, 'Học 2 năm, có bằng Trung cấp');
  assert.equal(tc.roadmapDuration, '2 năm');
  assert.equal(tc.universityPath, false);
  assert.equal(r.levels.find((l) => l.code === 'CAO_DANG').universityPath, true);
});

test('Câu hỏi nhanh trang chủ: câu hỏi nhiều nổi lên, câu lẻ/có thông tin cá nhân không hiện, ẩn được, chế độ nhập tay', async () => {
  const { normalizeQuestion, acceptable } = require('../src/services/popularQuestionService');
  assert.equal(normalizeQuestion('  Học phí BAO NHIÊU ạ??'), 'học phí bao nhiêu ạ');
  assert.equal(acceptable('Số của em là [số điện thoại] tư vấn giúp em'), false);
  assert.equal(acceptable('xem https://abc.vn có không'), false);
  assert.equal(acceptable('alo'), false);
  const ask = async (q, i, source = 'RAG', rating = null) => {
    const sid = require('crypto').randomUUID();
    await ctx.db.query('INSERT INTO chat_sessions (id, visitor_hash) VALUES (?, ?)', [sid, `v${i}`]);
    await ctx.db.query("INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'USER', ?)", [sid, q]);
    await ctx.db.query("INSERT INTO chat_messages (session_id, role, content, source, rating, created_at) VALUES (?, 'ASSISTANT', 'Trả lời', ?, ?, now() + interval '1 second')", [sid, source, rating]);
  };
  for (let i = 0; i < 5; i += 1) await ask(i % 2 ? 'Trường có xe buýt đưa đón không' : 'trường có xe buýt đưa đón không?', i);
  for (let i = 0; i < 3; i += 1) await ask('Học ngành ô tô ra làm gì', 10 + i);
  for (let i = 0; i < 2; i += 1) await ask('Câu hỏi chỉ hai người hỏi thôi', 20 + i);
  for (let i = 0; i < 4; i += 1) await ask('Câu trợ lý không trả lời được', 30 + i, 'FALLBACK');
  ctx.c.popularQuestionService.invalidate();
  const home = (await request(app).get('/api/handbook/popular-questions').expect(200)).body;
  assert.equal(home.items[0].question, 'Trường có xe buýt đưa đón không?', 'câu nhiều người hỏi nhất đứng đầu, gộp cách viết');
  assert.equal(home.items[0].sessions, 5);
  assert.ok(home.items.some((x) => x.question === 'Học ngành ô tô ra làm gì?'));
  assert.ok(!home.items.some((x) => /hai người|không trả lời/.test(x.question)));
  assert.ok(home.items.some((x) => x.source === 'PINNED'), 'chưa đủ câu thì bù bằng câu nhập tay');
  await request(app).put('/api/admin/popular-questions').set(H.lanhdao).send({ hidden: [] }).expect(403);
  const adm = (await request(app).put('/api/admin/popular-questions').set(H.phongts).send({ hidden: ['Trường có xe buýt đưa đón không?'], count: 3 }).expect(200)).body;
  assert.ok(adm.items.find((x) => x.question.startsWith('Trường có xe buýt')).hidden);
  const h2 = (await request(app).get('/api/handbook/popular-questions').expect(200)).body;
  assert.equal(h2.items.length, 3);
  assert.ok(!h2.items.some((x) => x.question.startsWith('Trường có xe buýt')));
  await request(app).put('/api/admin/popular-questions').set(H.phongts).send({ mode: 'MANUAL' }).expect(200);
  const h3 = (await request(app).get('/api/handbook/popular-questions').expect(200)).body;
  assert.ok(h3.items.every((x) => x.source === 'PINNED'));
  await request(app).put('/api/admin/popular-questions').set(H.phongts).send({ mode: 'XYZ' }).expect(400);
  await request(app).put('/api/admin/popular-questions').set(H.phongts).send({ mode: 'AUTO', hidden: [], count: 5 }).expect(200);
});

test('Đăng ký xét tuyển trực tuyến: chỉ họ tên/SĐT/email/địa chỉ + nguyện vọng; bắt OTP; gửi lại không tạo trùng; cán bộ cập nhật, xuất Excel', async () => {
  const { majors } = (await request(app).get('/api/handbook/majors').expect(200)).body;
  const [a, b] = majors.filter((m) => m.levels.length);
  const phone = '0966777888';
  const base = { fullName: 'Thí sinh Đăng ký', phone, address: 'Hà Nội', consent: true, wishes: [{ majorCode: a.code, level: a.levels[0] }] };
  await request(app).post('/api/registrations').send(base).expect(400); // thiếu OTP
  const otp = async () => {
    const s = (await request(app).post('/api/appointments/otp/send').send({ phone }).expect(200)).body;
    return (await request(app).post('/api/appointments/otp/verify').send({ phone, code: s.demoCode }).expect(200)).body.otpToken;
  };
  let t = await otp();
  await request(app).post('/api/registrations').send({ ...base, otpToken: t, wishes: [{ majorCode: a.code, level: 'KHONG_CO' }] }).expect(400);
  await request(app).post('/api/registrations').send({ ...base, otpToken: t, wishes: [] }).expect(400);
  await request(app).post('/api/registrations').send({ ...base, otpToken: t, wishes: [1, 2, 3, 4].map(() => ({ majorCode: a.code })) }).expect(400);
  await request(app).post('/api/registrations').send({ ...base, otpToken: t, consent: false }).expect(400);
  const r1 = (await request(app).post('/api/registrations').set('X-HHT-Source', 'facebook%7C/nganh-chi-tiet.html').send({ ...base, otpToken: t }).expect(201)).body;
  assert.match(r1.code, /^DK-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.equal(r1.updated, false);
  await request(app).post('/api/registrations').send({ ...base, otpToken: t }).expect(400); // phiếu OTP chỉ dùng 1 lần
  await ctx.db.query('DELETE FROM otp_requests WHERE phone = ?', [phone]); // bỏ thời gian chờ gửi lại mã
  t = await otp();
  const r2 = (await request(app).post('/api/registrations').send({ ...base, otpToken: t, wishes: [{ majorCode: b.code, level: b.levels[0] }, { majorCode: a.code, level: a.levels[0] }] }).expect(201)).body;
  assert.equal(r2.code, r1.code, 'SĐT đang chờ xử lý: cập nhật bản cũ');
  assert.equal(r2.updated, true);

  await request(app).get('/api/admin/registrations').set(H.khoacntt).expect(403);
  const list = (await request(app).get(`/api/admin/registrations?q=${phone}`).set(H.covui).expect(200)).body;
  assert.equal(list.total, 1);
  const row = list.items[0];
  assert.equal(row.wishes.length, 2);
  assert.equal(row.wishes[0].majorCode, b.code);
  assert.equal(row.phone_verified, true);
  assert.equal(row.source, 'facebook', 'lưu nguồn thí sinh biết tới trang');
  assert.equal(row.landing_page, '/nganh-chi-tiet.html');
  assert.deepEqual(Object.keys(row).filter((k) => /cccd|photo|image|file/i.test(k)), [], 'không lưu ảnh/giấy tờ');
  const byMajor = (await request(app).get(`/api/admin/registrations?majorCode=${encodeURIComponent(a.code)}`).set(H.phongts).expect(200)).body;
  assert.ok(byMajor.items.some((x) => x.id === row.id));
  const up = (await request(app).put(`/api/admin/registrations/${row.id}`).set(H.covui).send({ status: 'CONTACTED', note: 'Đã gọi, hẹn thứ Hai' }).expect(200)).body;
  assert.equal(up.status, 'CONTACTED');
  assert.equal(up.staff_note, 'Đã gọi, hẹn thứ Hai');
  await request(app).put(`/api/admin/registrations/${row.id}`).set(H.covui).send({ status: 'XYZ' }).expect(400);
  const hist = (await request(app).get(`/api/admin/registrations/${row.id}/history`).set(H.covui).expect(200)).body.items;
  assert.deepEqual(hist.map((h) => [h.from_status, h.to_status]), [[null, 'NEW'], ['NEW', 'NEW'], ['NEW', 'CONTACTED']]);
  assert.equal(hist[2].actor_name !== null, true);
  assert.equal(hist[2].note, 'Đã gọi, hẹn thứ Hai');
  const xlsx = await request(app).get('/api/admin/registrations/export?format=xlsx').set(H.phongts).buffer().parse((res, cb) => { const d = []; res.on('data', (c) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); }).expect(200);
  assert.match(xlsx.headers['content-type'], /spreadsheetml/);
  const csv = await request(app).get('/api/admin/registrations/export?format=csv').set(H.phongts).expect(200);
  assert.match(csv.text, /Mã đăng ký/);
  assert.match(csv.text, new RegExp(r1.code));
  const audit = (await ctx.db.query(`SELECT action FROM audit_logs WHERE target_type = 'REGISTRATION' ORDER BY id`)).rows.map((x) => x.action);
  assert.deepEqual(audit.slice(0, 2), ['REGISTRATION_CREATED', 'REGISTRATION_UPDATED']);
  assert.ok(audit.includes('REGISTRATION_EXPORT'));
});

test('Lưu trữ đầy đủ: bản cũ của nội dung (sửa/xóa) vào data_revisions, lượt xem tin không tạo bản; lịch sử câu hỏi chờ cán bộ; nhật ký tin Zalo/SMS', async () => {
  const { majors } = (await request(app).get('/api/admin/catalog/majors').set(H.phongts).expect(200)).body;
  const m = majors[0];
  const before = (await ctx.db.query('SELECT count(*)::int AS n FROM data_revisions WHERE table_name = ? AND row_key = ?', ['majors', m.code])).rows[0].n;
  await request(app).put(`/api/admin/catalog/majors/${m.code}`).set(H.phongts).send({ facilities: 'Xưởng mới 2027' }).expect(200);
  const rev = (await request(app).get(`/api/admin/archive/revisions?table=majors&key=${encodeURIComponent(m.code)}`).set(H.lanhdao).expect(200)).body.items;
  assert.equal(rev.length, before + 1);
  assert.ok(rev[0].changed.includes('facilities'));
  assert.equal(rev[0].old_data.code, m.code);
  await request(app).get('/api/admin/archive/revisions').set(H.covui).expect(403);

  const post = (await request(app).post('/api/admin/news').set(H.phongts).send({ title: 'Tin lưu trữ', body: 'Nội dung', status: 'PUBLISHED' }).expect(201)).body;
  const pid = post.id || post.post?.id;
  const slug = post.slug || post.post?.slug;
  const n0 = (await ctx.db.query("SELECT count(*)::int AS n FROM data_revisions WHERE table_name = 'news_posts' AND row_key = ?", [String(pid)])).rows[0].n;
  await request(app).get(`/api/news/${slug}`).expect(200);
  const n1 = (await ctx.db.query("SELECT count(*)::int AS n FROM data_revisions WHERE table_name = 'news_posts' AND row_key = ?", [String(pid)])).rows[0].n;
  assert.equal(n1, n0, 'tăng lượt xem không tạo bản lưu');
  await ctx.db.query('DELETE FROM news_posts WHERE id = ?', [pid]);
  const del = (await ctx.db.query("SELECT op, old_data FROM data_revisions WHERE table_name = 'news_posts' AND row_key = ? ORDER BY id DESC LIMIT 1", [String(pid)])).rows[0];
  assert.equal(del.op, 'DELETE');
  assert.equal(del.old_data.title, 'Tin lưu trữ');

  const hid = (await ctx.db.query("INSERT INTO handoff_requests (question, consent, contact_name, contact_phone, contact_email) VALUES ('Hỏi thử', TRUE, 'A', '0911222333', 'a@b.vn') RETURNING id")).rows[0].id;
  const staffId = (await ctx.db.query("SELECT id FROM staff WHERE username = 'covui'")).rows[0].id;
  await ctx.db.query("UPDATE handoff_requests SET status = 'ASSIGNED', assigned_to = ? WHERE id = ?", [staffId, hid]);
  await ctx.db.query("UPDATE handoff_requests SET promote_to_faq = TRUE WHERE id = ?", [hid]);
  const hh = (await request(app).get(`/api/admin/archive/handoffs/${hid}/history`).set(H.phongts).expect(200)).body.items;
  assert.deepEqual(hh.map((x) => [x.from_status, x.to_status]), [[null, 'NEW'], ['NEW', 'ASSIGNED']]);
  assert.ok(hh[1].to_staff_name);

  const { recordMessage } = require('../src/services/messageLog');
  await recordMessage(ctx.db, { channel: 'ZALO', purpose: 'mã OTP', phone: '0911000111', templateId: '123', status: 'FAILED', error: 'Zalo từ chối gửi (-124)' });
  const msgs = (await request(app).get('/api/admin/archive/messages?phone=0911000111').set(H.phongts).expect(200)).body;
  assert.equal(msgs.items[0].status, 'FAILED');
  assert.ok(msgs.thisMonth.some((x) => x.channel === 'ZALO' && x.status === 'FAILED'));
});
