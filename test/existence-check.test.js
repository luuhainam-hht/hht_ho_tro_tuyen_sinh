'use strict';
/** Không cho AI trả lời "Có" khi tài liệu không nhắc tới đúng thứ được hỏi ("Trường có bể bơi không?"). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { unsupportedExistenceClaim, existenceObject, isAffirmative } = require('../src/services/rag/existenceCheck');

const KTX = [{ title: 'Ký túc xá', content: 'Trường có Trung tâm Ký túc xá tại nhà K1, K2 và khu liên hợp thể thao (bóng đá, cầu lông). Được hỗ trợ bởi Đoàn trường.' }];

test('Lấy đúng sự vật trong câu hỏi có/không', () => {
  assert.deepEqual(existenceObject('Trường có bể bơi không?'), ['bể', 'bơi']);
  assert.deepEqual(existenceObject('Trường có ký túc xá không ạ'), ['ký', 'túc', 'xá']);
  assert.equal(existenceObject('Học phí bao nhiêu?'), null);
});

test('Nhận ra câu khẳng định', () => {
  assert.ok(isAffirmative('Có. Trường có khu thể thao…'));
  assert.ok(isAffirmative('Dạ có, trường có ký túc xá'));
  assert.ok(!isAffirmative('Hiện chưa có thông tin chính thức.'));
  assert.ok(!isAffirmative('Không, trường không có.'));
});

test('Chặn "Có" khi tài liệu không nhắc tới (so khớp có dấu: "bơi" khác "bởi")', () => {
  assert.equal(unsupportedExistenceClaim('Trường có bể bơi không?', 'Có. Trường có khu liên hợp thể thao.', KTX), true);
  assert.equal(unsupportedExistenceClaim('Trường có ký túc xá không?', 'Có, ký túc xá tại nhà K1, K2 [1].', KTX), false);
  assert.equal(unsupportedExistenceClaim('Trường có bể bơi không?', 'Hiện chưa có thông tin về bể bơi.', KTX), false);
  assert.equal(unsupportedExistenceClaim('Học phí bao nhiêu?', 'Có nhiều mức học phí.', KTX), false);
});
