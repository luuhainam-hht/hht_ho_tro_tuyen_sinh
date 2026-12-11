'use strict';
const { recordMessage } = require('./messageLog');
/**
 * Gửi mã OTP cho thí sinh qua Zalo – dịch vụ tin mẫu ZNS/ZBS của Zalo Official Account (OA) của Trường.
 * Thí sinh nhận tin "Mã xác thực đặt lịch nộp hồ sơ…" ngay trong Zalo theo SỐ ĐIỆN THOẠI (không cần quan tâm OA trước).
 *
 * Điều kiện phía Zalo (xem docs/GUI-MA-QUA-ZALO.md): OA đã xác thực tổ chức, ứng dụng trên developers.zalo.me liên kết OA,
 * mẫu tin OTP được Zalo duyệt (có template_id), tài khoản ZBS còn số dư.
 *
 * Mã truy cập (access token) Zalo chỉ sống ~25 giờ, mã làm mới (refresh token) dùng được MỘT lần và sống ~3 tháng:
 *  - lưu cả hai trong CSDL, mã hóa AES-256-GCM (bảng integration_tokens);
 *  - làm mới dưới khóa advisory -> nhiều máy chủ cùng chạy cũng không "đốt" mất refresh token;
 *  - làm mới chủ động mỗi khi access token còn < 2 giờ (lượt định kỳ 1 phút) -> refresh token luôn được gia hạn;
 *  - làm mới hỏng (refresh token hết hạn/thu hồi) -> báo Telegram, Quản trị dán mã mới ở trang Cấu hình › Gửi mã qua Zalo.
 */
const crypto = require('node:crypto');
const { createSecretBox } = require('../utils/secretBox');

const SEND_URL = 'https://business.openapi.zalo.me/message/template';
const OAUTH_URL = 'https://oauth.zaloapp.com/v4/oa/access_token';
const TOKEN_NAME = 'zalo_oa';
const APP_SECRET_NAME = 'zalo_app_secret'; // App Secret do Quản trị nhập trên trang quản trị (mã hóa), ưu tiên hơn biến môi trường
const APP_CACHE_MS = 30_000;
const REFRESH_BEFORE_MS = 2 * 3600_000;
const LOCK = 'hht-zalo-token';
/** Lỗi của Zalo nghĩa là access token hỏng/hết hạn -> làm mới rồi gửi lại một lần. */
const TOKEN_ERRORS = new Set([-124, -216, -14014, -14002]);

const ERROR_VI = {
  '-216': 'mã truy cập Zalo không hợp lệ', '-124': 'mã truy cập Zalo hết hạn', '-223': 'đã hết hạn mức gửi trong ngày (quota ZNS)',
  '-224': 'mẫu tin chưa được Zalo duyệt hoặc sai template_id', '-225': 'số điện thoại không hợp lệ', '-226': 'dữ liệu mẫu tin sai (tên tham số)',
  '-227': 'nội dung không khớp mẫu đã duyệt', '-118': 'số điện thoại chưa dùng Zalo hoặc chặn tin', '-108': 'số điện thoại không hợp lệ',
  '-1124': 'tài khoản ZBS hết số dư',
};
const describe = (code, msg) => ERROR_VI[String(code)] || msg || `lỗi ${code}`;

/** 0987654321 / +84987654321 -> 84987654321 */
function toZaloPhone(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (/^0\d{9}$/.test(d)) return `84${d.slice(1)}`;
  if (/^84\d{9}$/.test(d)) return d;
  return null;
}

function createZaloZns({ db, env, configService, logger = console, fetchImpl = (...a) => fetch(...a), onAlert = null, now = () => Date.now() }) {
  const box = createSecretBox(env.SECRET_ENCRYPTION_KEY || env.VISITOR_HASH_SECRET || 'hht-dev');
  const cfg = (k, d) => (configService?.getOr ? configService.getOr(k, d) : d);
  // App ID / App Secret: nhập trên trang quản trị (Cấu hình › Gửi mã qua Zalo) – lưu ZALO_APP_ID trong system_configs,
  // App Secret mã hóa trong integration_tokens. Chưa nhập thì dùng biến môi trường ZALO_APP_ID / ZALO_APP_SECRET như cũ.
  let appCache = { secret: null, at: 0 };
  async function loadApp(force = false) {
    if (!force && now() - appCache.at < APP_CACHE_MS) return;
    try {
      const { rows } = await db.query('SELECT value_enc FROM integration_tokens WHERE name = ?', [APP_SECRET_NAME]);
      appCache = { secret: rows[0]?.value_enc ? box.decrypt(rows[0].value_enc) || null : null, at: now() };
    } catch { appCache = { secret: null, at: now() }; }
  }
  const appId = () => String(cfg('ZALO_APP_ID', '') || env.ZALO_APP_ID || '').trim();
  const appSecret = () => appCache.secret || env.ZALO_APP_SECRET || '';
  const appConfigured = () => Boolean(appId() && appSecret());
  const templateId = () => String(cfg('ZALO_ZNS_TEMPLATE_ID', '') || env.ZALO_ZNS_TEMPLATE_ID || '').trim();
  let lastAlertAt = 0;

  async function readToken(c = db) {
    const { rows } = await c.query('SELECT value_enc, expires_at, last_error, updated_at FROM integration_tokens WHERE name = ?', [TOKEN_NAME]);
    if (!rows[0]) return null;
    const plain = box.decrypt(rows[0].value_enc);
    let v = null;
    try { v = plain ? JSON.parse(plain) : null; } catch { v = null; }
    return { ...(v || {}), expiresAt: rows[0].expires_at ? new Date(rows[0].expires_at).getTime() : 0, lastError: rows[0].last_error, updatedAt: rows[0].updated_at, broken: !v };
  }
  async function writeToken(c, { accessToken = null, refreshToken, expiresAt = null, lastError = null }) {
    await c.query(
      `INSERT INTO integration_tokens (name, value_enc, expires_at, last_error, updated_at) VALUES (?, ?, ?, ?, now())
       ON CONFLICT (name) DO UPDATE SET value_enc = EXCLUDED.value_enc, expires_at = EXCLUDED.expires_at, last_error = EXCLUDED.last_error, updated_at = now()`,
      [TOKEN_NAME, box.encrypt(JSON.stringify({ accessToken, refreshToken })), expiresAt ? new Date(expiresAt).toISOString() : null, lastError],
    );
  }

  function alert(text) {
    if (!onAlert || now() - lastAlertAt < 3600_000) return;
    lastAlertAt = now();
    try { onAlert(text); } catch { /* bỏ qua */ }
  }

  /** Đổi refresh token lấy cặp mã mới. Gọi trong transaction đã giữ khóa LOCK. */
  async function refreshWith(c, refreshToken) {
    const body = new URLSearchParams({ refresh_token: refreshToken, app_id: appId(), grant_type: 'refresh_token' });
    const r = await fetchImpl(OAUTH_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', secret_key: String(appSecret()) }, body, signal: AbortSignal.timeout(10_000),
    });
    let j = {};
    try { j = await r.json(); } catch { /* không phải JSON */ }
    if (!r.ok || !j.access_token || !j.refresh_token) {
      const msg = `Làm mới mã Zalo lỗi: ${j.error_description || j.message || j.error_name || j.error || r.status}`;
      throw Object.assign(new Error(msg), { zaloRefresh: true });
    }
    const expiresAt = now() + (Number(j.expires_in) || 90_000) * 1000;
    await writeToken(c, { accessToken: j.access_token, refreshToken: j.refresh_token, expiresAt });
    return j.access_token;
  }

  /** Access token còn hạn (làm mới nếu cần). force: bắt buộc làm mới (Zalo báo token hỏng). */
  async function accessToken({ force = false } = {}) {
    await loadApp();
    if (!appConfigured()) throw new Error('Chưa nhập App ID / App Secret của ứng dụng Zalo (Cấu hình › Gửi mã qua Zalo)');
    const cur = await readToken();
    if (!force && cur?.accessToken && cur.expiresAt - now() > REFRESH_BEFORE_MS) return cur.accessToken;
    const out = await db.withTransaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext(?))', [LOCK]);
      const t = await readToken(c); // đọc lại sau khi có khóa: máy chủ khác có thể vừa làm mới xong
      if (!force && t?.accessToken && t.expiresAt - now() > REFRESH_BEFORE_MS) return { token: t.accessToken };
      if (force && t?.accessToken && cur?.accessToken && t.accessToken !== cur.accessToken) return { token: t.accessToken };
      const refresh = t?.refreshToken || env.ZALO_REFRESH_TOKEN;
      if (!refresh) throw new Error('Chưa có mã làm mới Zalo (refresh token) – dán ở trang Cấu hình › Gửi mã qua Zalo');
      try {
        return { token: await refreshWith(c, refresh) };
      } catch (err) {
        return { err }; // không ném trong transaction: để ghi lại lỗi (ném sẽ rollback cả dòng lỗi)
      }
    });
    if (out.err) {
      const err = out.err;
      if (err.zaloRefresh) {
        await db.query(
          `INSERT INTO integration_tokens (name, value_enc, last_error, updated_at) VALUES (?, '', ?, now())
           ON CONFLICT (name) DO UPDATE SET last_error = EXCLUDED.last_error, updated_at = now()`, [TOKEN_NAME, err.message],
        ).catch(() => {});
        alert(`❌ Không làm mới được mã truy cập Zalo OA (${err.message}). Thí sinh sẽ không nhận được mã qua Zalo – Quản trị vào Cấu hình › Gửi mã qua Zalo để dán mã làm mới mới.`);
      }
      throw err;
    }
    return out.token;
  }

  async function post(token, body) {
    const r = await fetchImpl(SEND_URL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', access_token: token }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    let j = {};
    try { j = await r.json(); } catch { /* không phải JSON */ }
    return { httpOk: r.ok, ...j };
  }

  /**
   * Gửi mã OTP. Trả {msgId} hoặc ném lỗi (message tiếng Việt cho log; nơi gọi tự chọn câu báo cho thí sinh).
   * Tham số mẫu: ZALO_ZNS_OTP_PARAM (mặc định "otp") + ZALO_ZNS_EXTRA_DATA (JSON, thay {minutes}).
   */
  async function sendOtp(phone, code, { minutes = 5 } = {}) {
    if (!templateId()) throw new Error('Chưa nhập mã mẫu tin ZALO_ZNS_TEMPLATE_ID');
    let extra = {};
    try { extra = JSON.parse(cfg('ZALO_ZNS_EXTRA_DATA', '') || '{}'); } catch { extra = {}; }
    const templateData = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v).replace(/\{minutes\}/g, String(minutes))]));
    templateData[cfg('ZALO_ZNS_OTP_PARAM', 'otp') || 'otp'] = String(code);
    return sendTemplate(phone, templateId(), templateData, { purpose: 'mã OTP' });
  }

  /** Gửi một tin mẫu ZBS bất kỳ (OTP, nhắc lịch hẹn…). Token hỏng -> làm mới, gửi lại 1 lần. */
  async function sendTemplate(phone, tplId, templateData, { purpose = 'tin' } = {}) {
    try {
      const r = await sendTemplateRaw(phone, tplId, templateData, { purpose });
      await recordMessage(db, { channel: 'ZALO', purpose, phone, templateId: tplId, status: 'SENT', providerMsgId: r.msgId }, logger);
      return r;
    } catch (err) {
      await recordMessage(db, { channel: 'ZALO', purpose, phone, templateId: tplId, status: 'FAILED', error: err.message }, logger);
      throw err;
    }
  }
  async function sendTemplateRaw(phone, tplId, templateData, { purpose = 'tin' } = {}) {
    const to = toZaloPhone(phone);
    if (!to) throw new Error('Số điện thoại không hợp lệ cho Zalo');
    if (!tplId) throw new Error('Chưa có mã mẫu tin Zalo');
    const body = { phone: to, template_id: String(tplId), template_data: templateData, tracking_id: crypto.randomUUID() };
    if (cfg('ZALO_ZNS_DEV_MODE', false) === true) body.mode = 'development'; // gửi thử tới SĐT quản trị OA, không tính phí

    let res = await post(await accessToken(), body);
    if (TOKEN_ERRORS.has(Number(res.error))) res = await post(await accessToken({ force: true }), body);
    if (Number(res.error) !== 0 || !res.httpOk) {
      const err = new Error(`Zalo từ chối gửi (${res.error}): ${describe(res.error, res.message)}`);
      err.zaloCode = Number(res.error);
      if ([-223, -224, -226, -227, -1124].includes(err.zaloCode)) alert(`❌ Gửi ${purpose} qua Zalo lỗi: ${describe(res.error, res.message)}. Kiểm tra mẫu tin / số dư ZBS.`);
      throw err;
    }
    return { msgId: res.data?.msg_id || null, quota: res.data?.quota || null };
  }

  /** Lượt định kỳ: làm mới trước khi hết hạn để refresh token luôn được gia hạn (không chết sau 3 tháng không dùng). */
  async function keepAlive() {
    await loadApp();
    if (!appConfigured()) return null;
    const cur = await readToken();
    if (!cur?.refreshToken && !env.ZALO_REFRESH_TOKEN) return null;
    if (cur?.accessToken && cur.expiresAt - now() > REFRESH_BEFORE_MS) return null;
    if (cur?.lastError && cur.updatedAt && now() - new Date(cur.updatedAt).getTime() < 15 * 60_000) return null; // vừa lỗi: chờ 15 phút
    await accessToken();
    return true;
  }

  /** Quản trị dán refresh token mới (lấy từ công cụ API Explorer của Zalo): đổi ngay lấy access token để kiểm tra. */
  async function setRefreshToken(refreshToken) {
    await loadApp(true);
    if (!appConfigured()) throw new Error('Chưa nhập App ID / App Secret của ứng dụng Zalo (ô phía trên)');
    return db.withTransaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext(?))', [LOCK]);
      await refreshWith(c, String(refreshToken).trim());
      return status(c);
    });
  }

  /** Quản trị lưu App Secret (mã hóa). Chuỗi rỗng = xóa, quay về biến môi trường. */
  async function setAppSecret(secret) {
    const s = String(secret || '').trim();
    if (!s) await db.query('DELETE FROM integration_tokens WHERE name = ?', [APP_SECRET_NAME]);
    else {
      await db.query(
        `INSERT INTO integration_tokens (name, value_enc, updated_at) VALUES (?, ?, now())
         ON CONFLICT (name) DO UPDATE SET value_enc = EXCLUDED.value_enc, last_error = NULL, updated_at = now()`, [APP_SECRET_NAME, box.encrypt(s)],
      );
    }
    await loadApp(true);
  }

  async function status(c = db) {
    await loadApp(true);
    const t = await readToken(c);
    return {
      appConfigured: appConfigured(), appId: appId() || null, appIdSource: cfg('ZALO_APP_ID', '') ? 'ADMIN' : (env.ZALO_APP_ID ? 'ENV' : null),
      appSecretSource: appCache.secret ? 'ADMIN' : (env.ZALO_APP_SECRET ? 'ENV' : null),
      otpParam: cfg('ZALO_ZNS_OTP_PARAM', 'otp'), templateId: templateId() || null, devMode: cfg('ZALO_ZNS_DEV_MODE', false) === true,
      hasToken: Boolean(t?.refreshToken), tokenBroken: Boolean(t?.broken), accessExpiresAt: t?.expiresAt ? new Date(t.expiresAt).toISOString() : null,
      lastError: t?.lastError || null, updatedAt: t?.updatedAt || null, envRefreshToken: Boolean(env.ZALO_REFRESH_TOKEN),
      ready: appConfigured() && Boolean(templateId()) && (Boolean(t?.refreshToken) || Boolean(env.ZALO_REFRESH_TOKEN)),
    };
  }

  return { sendOtp, sendTemplate, accessToken, keepAlive, setRefreshToken, setAppSecret, status, appConfigured };
}

module.exports = { createZaloZns, toZaloPhone };
