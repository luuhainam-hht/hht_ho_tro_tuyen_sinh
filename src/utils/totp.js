'use strict';
/**
 * Mã xác thực 2 lớp theo thời gian (TOTP, RFC 6238) – dùng được với Google Authenticator, Microsoft Authenticator,
 * Authy… Không cần thư viện ngoài: HMAC-SHA1, bước 30 giây, 6 chữ số, chấp nhận lệch ±1 bước (đồng hồ điện thoại lệch).
 */
const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;

function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error('Mã bí mật không hợp lệ');
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** 160 bit ngẫu nhiên, mã hóa base32 (dạng ứng dụng xác thực yêu cầu). */
const generateSecret = () => base32Encode(crypto.randomBytes(20));

const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / STEP_SECONDS);

function codeAt(secret, step) {
  const key = base32Decode(secret);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * Kiểm tra mã 6 số. Trả về bước thời gian khớp (để chặn dùng lại mã), hoặc null.
 * lastStep: bước đã dùng lần trước – mã cùng bước hoặc cũ hơn bị từ chối (chống phát lại).
 */
function verify(secret, code, { window = 1, lastStep = null, now = Date.now() } = {}) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const cur = stepAt(now);
  for (let d = -window; d <= window; d += 1) {
    const s = cur + d;
    if (lastStep !== null && lastStep !== undefined && s <= Number(lastStep)) continue;
    const expected = codeAt(secret, s);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return s;
  }
  return null;
}

/** Đường dẫn otpauth:// để ứng dụng xác thực quét mã QR. */
function otpauthUrl({ issuer, account, secret }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}

/** 8 mã dự phòng dạng "abcd-efgh" (dùng khi mất điện thoại; mỗi mã dùng 1 lần). */
function generateRecoveryCodes(n = 8) {
  const alpha = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: n }, () => {
    const b = crypto.randomBytes(8);
    const s = [...b].map((x) => alpha[x % alpha.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}
const normalizeRecovery = (code) => String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');

module.exports = { generateSecret, verify, codeAt, stepAt, otpauthUrl, generateRecoveryCodes, normalizeRecovery, base32Encode, base32Decode };
