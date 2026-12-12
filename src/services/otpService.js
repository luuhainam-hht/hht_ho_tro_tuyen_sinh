'use strict';
const { recordMessage } = require('./messageLog');
/**
 * Xác thực số điện thoại bằng mã OTP khi đặt lịch nộp hồ sơ.
 *   send(phone)          -> tạo mã 6 số (chỉ lưu băm), gửi SMS qua cổng cấu hình; chế độ DEMO trả mã để hiện trên màn hình.
 *   verify(phone, code)  -> đúng mã thì cấp "phiếu xác thực" (token ngẫu nhiên, dùng 1 lần, hạn 30 phút).
 *   consume(c, phone, t) -> trong transaction đặt lịch: kiểm tra và đánh dấu đã dùng phiếu.
 * Chống lạm dụng: chờ OTP_RESEND_SECONDS giữa hai lần gửi, tối đa OTP_MAX_PER_HOUR mã/giờ/SĐT, 5 lần nhập sai/mã.
 */
const crypto = require('node:crypto');
const env = require('../config/env');
const { HttpError } = require('../utils/httpError');
const { hmac, sha256 } = require('../utils/crypto');

const MAX_ATTEMPTS = 5;
const TOKEN_TTL_MINUTES = 30;

function createOtpService({ db, configService, logger = console, fetchImpl = (...a) => fetch(...a), zalo = null }) {
  const secret = () => env.VISITOR_HASH_SECRET || 'hht-otp';
  const codeHash = (phone, code) => hmac(secret(), `otp:${phone}:${code}`);
  const cfg = (k, d) => configService.getOr(k, d);
  const required = () => cfg('OTP_REQUIRED', true) === true;
  const mode = () => cfg('OTP_MODE', 'DEMO');

  /** Gửi tin qua cổng SMS: thay {phone} {message} {apiKey} {secretKey} trong URL / nội dung. */
  async function sendSms(phone, message, { purpose = 'mã OTP' } = {}) {
    try {
      await sendSmsRaw(phone, message);
      await recordMessage(db, { channel: 'SMS', purpose, phone, status: 'SENT' }, logger);
    } catch (err) {
      await recordMessage(db, { channel: 'SMS', purpose, phone, status: 'FAILED', error: err.message }, logger);
      throw err;
    }
  }
  async function sendSmsRaw(phone, message) {
    const url = cfg('SMS_GATEWAY_URL', '');
    if (!url) throw new HttpError(503, 'Chưa cấu hình cổng SMS. Vui lòng gọi hotline để được hỗ trợ đặt lịch.');
    const vars = {
      phone, phone84: phone.replace(/^0/, '84'), message,
      apiKey: process.env.SMS_API_KEY || '', secretKey: process.env.SMS_SECRET_KEY || '', brandname: process.env.SMS_BRANDNAME || '',
    };
    const fill = (tpl, enc) => tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? enc(vars[k]) : m));
    const method = cfg('SMS_GATEWAY_METHOD', 'GET');
    const headers = {};
    if (process.env.SMS_GATEWAY_AUTH) headers.Authorization = process.env.SMS_GATEWAY_AUTH;
    let body;
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      body = fill(cfg('SMS_GATEWAY_BODY', '') || '{"phone":"{phone}","message":"{message}"}', (x) => JSON.stringify(String(x)).slice(1, -1));
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetchImpl(fill(url, encodeURIComponent), { method, headers, body, signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      logger.warn('[otp] gửi SMS lỗi:', err.message);
      throw new HttpError(502, 'Không gửi được tin nhắn mã xác thực, vui lòng thử lại sau ít phút hoặc gọi hotline.');
    } finally { clearTimeout(timer); }
  }

  // Kênh thí sinh được chọn theo chế độ OTP: DEMO/ZALO_SMS cho chọn cả hai; SMS chỉ SMS; ZALO chỉ Zalo.
  function channelsFor(m = mode()) {
    if (m === 'SMS') return ['SMS'];
    if (m === 'ZALO') return ['ZALO'];
    return ['ZALO', 'SMS'];
  }

  async function send(phone, { ip = null, channel: preferred = null } = {}) {
    if (!phone) throw new HttpError(400, 'Vui lòng nhập số điện thoại');
    const { rows: recent } = await db.query(
      `SELECT created_at FROM otp_requests WHERE phone = ? AND created_at > now() - interval '1 hour' ORDER BY created_at DESC`, [phone],
    );
    const wait = cfg('OTP_RESEND_SECONDS', 60);
    if (recent[0]) {
      const passed = (Date.now() - new Date(recent[0].created_at).getTime()) / 1000;
      if (passed < wait) throw Object.assign(new HttpError(429, `Vui lòng chờ ${Math.ceil(wait - passed)} giây rồi gửi lại mã`), { details: { retryAfter: Math.ceil(wait - passed) } });
    }
    if (recent.length >= cfg('OTP_MAX_PER_HOUR', 5)) throw new HttpError(429, 'Số điện thoại này đã nhận quá nhiều mã trong 1 giờ. Vui lòng thử lại sau hoặc gọi hotline.');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const minutes = cfg('OTP_TTL_MINUTES', 5);
    const smsText = () => cfg('SMS_MESSAGE_TEMPLATE', 'Ma xac thuc HHT: {code}').replace(/\{code\}/g, code).replace(/\{minutes\}/g, String(minutes));
    const m = mode();
    const offered = channelsFor(m);
    // Thí sinh chọn kênh nhận mã (Zalo / SMS). Kênh không được bật thì dùng kênh mặc định của chế độ.
    const want = offered.includes(preferred) ? preferred : offered[0];
    let channel = m === 'DEMO' ? 'DEMO' : want;
    if (m === 'DEMO') { /* chạy thử: không gửi thật */ } else if (want === 'SMS') {
      await sendSms(phone, smsText());
    } else {
      // Zalo (tin mẫu ZNS của OA Trường); chế độ ZALO_SMS: Zalo lỗi (SĐT không dùng Zalo, hết quota…) thì gửi SMS.
      try {
        if (!zalo) throw new Error('Chưa khởi tạo kênh Zalo');
        await zalo.sendOtp(phone, code, { minutes });
        channel = 'ZALO';
      } catch (err) {
        logger.warn('[otp] gửi qua Zalo lỗi:', err.message);
        if (m !== 'ZALO_SMS') throw new HttpError(502, 'Không gửi được mã qua Zalo (số điện thoại cần dùng Zalo). Vui lòng chọn nhận qua SMS, thử lại sau ít phút hoặc gọi hotline.');
        await sendSms(phone, smsText());
        channel = 'SMS';
      }
    }
    await db.query(
      `INSERT INTO otp_requests (phone, code_hash, expires_at, ip) VALUES (?, ?, now() + (? || ' minutes')::interval, ?)`,
      [phone, codeHash(phone, code), String(minutes), ip],
    );
    return {
      sent: true, expiresInSeconds: minutes * 60, resendAfterSeconds: wait, mode: m, channel, requested: want,
      // Chế độ chạy thử (chưa có cổng SMS): trả mã để thí sinh/cán bộ thử quy trình. Không dùng khi vận hành thật.
      ...(m === 'DEMO' ? { demoCode: code } : {}),
    };
  }

  async function verify(phone, code) {
    if (!phone || !/^\d{6}$/.test(String(code || ''))) throw new HttpError(400, 'Mã xác thực gồm 6 chữ số');
    return db.withTransaction(async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM otp_requests WHERE phone = ? AND verified_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [phone],
      );
      const r = rows[0];
      if (!r) throw new HttpError(400, 'Bạn chưa yêu cầu mã xác thực cho số điện thoại này');
      if (new Date(r.expires_at) < new Date()) throw new HttpError(400, 'Mã xác thực đã hết hạn, vui lòng bấm "Gửi lại mã"');
      if (r.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'Bạn nhập sai quá nhiều lần, vui lòng bấm "Gửi lại mã"');
      if (r.code_hash !== codeHash(phone, String(code))) {
        await c.query('UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ?', [r.id]);
        const left = MAX_ATTEMPTS - r.attempts - 1;
        throw new HttpError(400, left > 0 ? `Mã xác thực không đúng (còn ${left} lần thử)` : 'Mã xác thực không đúng. Vui lòng bấm "Gửi lại mã"');
      }
      const token = crypto.randomBytes(24).toString('base64url');
      await c.query(
        `UPDATE otp_requests SET verified_at = now(), token_hash = ?, token_expires = now() + (? || ' minutes')::interval WHERE id = ?`,
        [sha256(token), String(TOKEN_TTL_MINUTES), r.id],
      );
      return { verified: true, otpToken: token, expiresInSeconds: TOKEN_TTL_MINUTES * 60 };
    });
  }

  /** Dùng phiếu xác thực trong transaction đặt lịch. Trả true nếu hợp lệ (và đánh dấu đã dùng). */
  async function consume(c, phone, token) {
    if (!token || !phone) return false;
    const { rows } = await c.query(
      `UPDATE otp_requests SET used_at = now()
        WHERE token_hash = ? AND phone = ? AND used_at IS NULL AND token_expires > now() RETURNING id`,
      [sha256(String(token)), phone],
    );
    return rows.length > 0;
  }

  /** Dọn bản ghi cũ (gọi trong việc dọn dữ liệu hằng ngày). */
  const purge = () => db.query("DELETE FROM otp_requests WHERE created_at < now() - interval '7 days'");

  return { send, verify, consume, purge, required, mode, sendSms, channelsFor };
}

module.exports = { createOtpService };
