'use strict';
/** Khớp Hỏi đáp bằng từ khóa (chế độ không có AI / AI hết hạn mức): chọn đúng FAQ theo ý chính của câu hỏi. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFaqMatcher } = require('../src/services/faqMatcher');
const { keywords } = require('../src/utils/textNormalize');

const FAQS = [
  ['Năm học 2026–2027 trường tuyển bao nhiêu chỉ tiêu?', []],
  ['Học phí của trường là bao nhiêu?', []],
  ['Trường có những khoa nào?', []],
  ['Hệ 9+ là gì?', []],
  ['Hệ 9+ có những ngành nào, chỉ tiêu bao nhiêu?', []],
  ['Mã trường của HHT là gì?', ['Mã tuyển sinh của trường?']],
  ['Email, fanpage của trường?', ['Liên hệ qua Facebook?']],
  ['Số điện thoại tư vấn tuyển sinh?', ['Hotline tuyển sinh?']],
].map(([question, variants], i) => ({ id: i + 1, question, variants, answer: `Đáp án ${i + 1}`, embedding: null }));

function matcher() {
  const db = { query: async () => ({ rows: FAQS }) };
  const configService = { get: (k) => ({ CURRENT_ADMISSION_YEAR: 2026, FAQ_LEXICAL_MATCH_SCORE: 0.62, FAQ_MATCH_SCORE: 0.85 })[k] };
  return createFaqMatcher({ db, configService });
}

test('Từ để hỏi ("bao nhiêu", "mấy") không làm khớp nhầm khi so FAQ; "máy" (máy tính) vẫn giữ', () => {
  assert.deepEqual(keywords('Trường có bao nhiêu khoa?', { questionWords: false }), ['khoa']);
  assert.ok(keywords('Trường có bao nhiêu khoa?').includes('bao')); // tìm tài liệu vẫn giữ nguyên như cũ
  assert.ok(keywords('Sửa chữa máy tính học mấy năm?', { questionWords: false }).includes('may'));
});

test('Chọn đúng FAQ theo ý chính, không chọn FAQ ngắn chỉ trùng vài từ', async () => {
  const m = matcher();
  const cases = [
    ['Trường có bao nhiêu khoa?', 'Trường có những khoa nào?'],
    ['Hệ 9+ có những ngành nào?', 'Hệ 9+ có những ngành nào, chỉ tiêu bao nhiêu?'],
    ['Hệ 9+ là gì vậy ạ', 'Hệ 9+ là gì?'],
    ['Cho em xin email với fanpage của trường', 'Email, fanpage của trường?'],
    ['Học phí một tháng bao nhiêu?', 'Học phí của trường là bao nhiêu?'],
  ];
  for (const [q, expected] of cases) {
    const { best } = await m.match({ question: q, kbVersion: 1 });
    assert.equal(best?.faq.question, expected, q);
  }
});

test('Câu ngoài phạm vi không khớp FAQ nào', async () => {
  const m = matcher();
  for (const q of ['Trường có bể bơi không?', 'Học phí Đại học Bách khoa Hà Nội bao nhiêu?', 'Giá vàng hôm nay?']) {
    assert.equal((await m.match({ question: q, kbVersion: 1 })).best, null, q);
  }
});
