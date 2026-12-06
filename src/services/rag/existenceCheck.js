'use strict';
/**
 * Chặn AI khẳng định "Có" cho câu hỏi dạng "Trường có X không?" khi tài liệu không hề nhắc tới X.
 * Ví dụ thật (đánh giá 06/12/2026): "Trường có bể bơi không?" -> AI trả lời "Có…" chỉ vì tài liệu nói về
 * "khu liên hợp thể thao". So khớp từ khóa thông thường bỏ dấu nên "bơi" trùng "bởi" và vẫn coi là có căn cứ.
 * Ở đây so khớp CÓ DẤU, từng từ: mọi từ nội dung của X phải xuất hiện trong ngữ cảnh đã đưa cho AI.
 */
const { ACCENTED_STOPWORDS } = require('../../utils/textNormalize');

// Từ chung chung không dùng để kiểm tra (xuất hiện ở X nhưng không phải tên sự vật).
const GENERIC = new Set(['được', 'đang', 'đã', 'sẽ', 'nào', 'gì', 'ở', 'tại', 'cho', 'em', 'con', 'mình', 'riêng', 'nhiều', 'nhà', 'trường', 'hht']);

const tokenize = (s) => (String(s ?? '').normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);

/** Lấy cụm X trong câu "… có X không/ko/chưa?"; null nếu không phải dạng câu hỏi có/không. */
function existenceObject(question) {
  const q = tokenize(question).join(' ');
  const m = q.match(/(?:^|\s)có\s+(.+?)\s+(?:không|ko|k|hông|chưa)(?:\s|$)/u);
  if (!m) return null;
  const words = m[1].split(' ').filter((w) => !ACCENTED_STOPWORDS.has(w) && !GENERIC.has(w) && w.length > 1);
  return words.length ? words : null;
}

/** AI trả lời khẳng định ("Có", "Có ạ", "Dạ có", "Trường có…") ở câu đầu. */
function isAffirmative(answer) {
  const first = tokenize(String(answer).split(/[.!?\n]/)[0]).slice(0, 4);
  return first[0] === 'có' || (first[0] === 'dạ' && first[1] === 'có') || (first.includes('có') && !first.includes('không') && !first.includes('chưa'));
}

/**
 * true = câu trả lời khẳng định một thứ mà ngữ cảnh không nhắc tới -> phải loại.
 * @param {string} question
 * @param {string} answer
 * @param {Array<{content:string,title?:string,heading_path?:string}>} chunks
 */
function unsupportedExistenceClaim(question, answer, chunks) {
  const words = existenceObject(question);
  if (!words || !isAffirmative(answer)) return false;
  const ctx = new Set(tokenize((chunks || []).map((c) => `${c.title || ''} ${c.heading_path || ''} ${c.content || ''}`).join(' ')));
  return words.some((w) => !ctx.has(w));
}

module.exports = { unsupportedExistenceClaim, existenceObject, isAffirmative };
