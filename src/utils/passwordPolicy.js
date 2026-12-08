'use strict';
const { HttpError } = require('./httpError');

const PASSWORD_MIN_LENGTH = 10;

/** Đủ dài + có chữ + có số; độ dài quan trọng hơn ký tự đặc biệt. minLength lấy từ PASSWORD_MIN_LENGTH (cấu hình). */
function assertStrongPassword(password, username = '', minLength = PASSWORD_MIN_LENGTH) {
  if (typeof password !== 'string' || password.length < minLength) {
    throw new HttpError(400, `Mật khẩu phải có ít nhất ${minLength} ký tự`);
  }
  if (password.length > 200) throw new HttpError(400, 'Mật khẩu không dài quá 200 ký tự');
  if (!/[A-Za-zÀ-ỹ]/.test(password) || !/\d/.test(password)) {
    throw new HttpError(400, 'Mật khẩu phải có cả chữ và số');
  }
  if (username && password.toLowerCase().includes(username.toLowerCase())) {
    throw new HttpError(400, 'Mật khẩu không được chứa tên đăng nhập');
  }
  const weak = predictableReason(password);
  if (weak) throw new HttpError(400, `Mật khẩu quá dễ đoán: ${weak}`);
}

/**
 * Từ hay bị dùng làm mật khẩu (đã bỏ dấu, chữ thường). Kẻ dò mật khẩu luôn thử các từ này kèm số/năm/ký tự
 * đặc biệt ("Matkhau@2026", "Hht123456!"), nên phần CHỮ của mật khẩu trùng hẳn một từ dưới đây là bị từ chối.
 */
const COMMON_WORDS = new Set([
  'password', 'passwd', 'pass', 'matkhau', 'mk', 'admin', 'administrator', 'quantri', 'qtv', 'root', 'user', 'test', 'guest', 'demo',
  'qwerty', 'qwertyuiop', 'asdf', 'asdfgh', 'asdfghjkl', 'zxcvbn', 'zxcvbnm', 'qaz', 'qazwsx', 'abc', 'abcd', 'abcde', 'abcdef', 'abcxyz', 'aaa',
  'iloveyou', 'anhyeuem', 'emyeuanh', 'yeuem', 'welcome', 'hello', 'xinchao', 'letmein', 'secret', 'baomat',
  'hht', 'hhtedu', 'hhtech', 'hanoihightech', 'tuyensinh', 'tuyensinhhht', 'caodang', 'congnghe', 'congnghecao', 'cdcnc', 'hanoi', 'vietnam', 'truong',
]);
const TOP_PASSWORDS = new Set(['1234567890', '0123456789', '12345678910', '123456789a', 'a123456789', '1qaz2wsx3edc', '1q2w3e4r5t6y', '11111111111']);

function stripDiacritics(t) { return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D'); }

/** Lý do mật khẩu dễ đoán, hoặc null. Không chặn mật khẩu dài kiểu cụm từ ("toi di hoc luc 7 gio sang"). */
function predictableReason(password) {
  const p = stripDiacritics(password).toLowerCase();
  if (TOP_PASSWORDS.has(p)) return 'nằm trong danh sách mật khẩu phổ biến';
  if (new Set(p).size < 5) return 'dùng quá ít ký tự khác nhau';
  const letters = p.replace(/[^a-z]/g, '');
  if (COMMON_WORDS.has(letters)) return `phần chữ "${letters}" là từ hay bị dò (thêm số/ký tự đặc biệt vẫn dễ đoán)`;
  const digits = p.replace(/[^0-9]/g, '');
  if (letters.length <= 2 && /^(0?1?2?3?4?5?6?7?8?9?0?)$|^(\d)\1+$/.test(digits) && digits.length >= 6) return 'chủ yếu là dãy số liên tiếp hoặc lặp lại';
  return null;
}

module.exports = { assertStrongPassword, predictableReason, PASSWORD_MIN_LENGTH };
