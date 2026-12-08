'use strict';
/**
 * Đăng nhập cán bộ: token ngẫu nhiên phía server (bảng staff_sessions), thu hồi được ngay.
 * Khóa sau nhiều lần sai, phiên 8 giờ, tự hết khi bỏ máy SESSION_IDLE_MINUTES (nhóm tham số SECURITY).
 *
 * Xác nhận 2 lớp qua Telegram (thay mã ứng dụng Authenticator):
 *  - Mỗi cán bộ liên kết Telegram riêng một lần (bấm đường dẫn t.me/<bot>?start=<mã> -> bot ghi nhận).
 *  - Đăng nhập đúng mật khẩu trên máy CHƯA NHỚ -> bot gửi mã 6 số kèm nút "✅ Đúng là tôi" / "🚫 Không phải tôi".
 *    Nhập mã hoặc bấm "Đúng là tôi" đều vào được; "Không phải tôi" -> khóa tài khoản + báo Quản trị ngay.
 *  - Tích "Ghi nhớ máy này" -> 30 ngày không hỏi lại trên trình duyệt đó (thu hồi được).
 *  - 8 mã dự phòng (dùng khi không mở được Telegram); mỗi mã dùng 1 lần.
 *  - Nhóm trong TWO_FACTOR_REQUIRED bắt buộc liên kết; bot chưa cấu hình thì tạm không bắt buộc (tránh khóa ngoài mọi người).
 * Mọi lần đăng nhập (thành công / sai / bị khóa / bị chặn) ghi nhật ký -> báo Telegram (changeNotifier).
 */
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { HttpError } = require('../utils/httpError');
const { sha256 } = require('../utils/crypto');
const { NOW } = require('../utils/sqlUpdate');
const { assertStrongPassword } = require('../utils/passwordPolicy');
const { generateRecoveryCodes, normalizeRecovery } = require('../utils/totp');
const staffRepository = require('../repositories/staffRepository');
const sessionRepository = require('../repositories/sessionRepository');
const auditRepository = require('../repositories/auditRepository');
const { permissionsOf } = require('../constants/roles');

const TWO_FACTOR_GROUPS = Object.freeze({
  NONE: [], SUPER_ADMIN: ['SUPER_ADMIN'], MANAGERS: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE'],
  ALL: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'],
});
const CHALLENGE_TTL_SECONDS = 5 * 60;
const CHALLENGE_MAX_ATTEMPTS = 5;
const LINK_CODE_TTL_SECONDS = 10 * 60;
const TRUSTED_DEVICE_DAYS = 30;
const DENY_LOCK_MINUTES = 60;

const SESSION_TTL_SECONDS = 8 * 60 * 60;
const LOGIN_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_LOCK_SECONDS = 15 * 60;
const BCRYPT_ROUNDS = 12;
const DUMMY_HASH = bcrypt.hashSync('khong-ton-tai-tai-khoan', 4); // cân thời gian khi sai username
const lockedMessage = (minutes) => `Tài khoản tạm khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau ${minutes} phút.`;
const shortUa = (ua) => String(ua || '').slice(0, 160) || null;
const recoveryHash = (code) => sha256(`recovery:${normalizeRecovery(code)}`);

/** "Chrome trên Windows" – mô tả ngắn thiết bị cho tin Telegram và danh sách máy đã nhớ. */
function deviceLabel(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /CocCoc|coc_coc/i.test(s) ? 'Cốc Cốc' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox'
    : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Trình duyệt';
  const os = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iPhone/iPad' : /Mac OS/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : 'không rõ hệ điều hành';
  return `${browser} trên ${os}`;
}

function securityPolicy(configService, { telegramReady = true } = {}) {
  const get = (k, d) => (configService?.getOr ? configService.getOr(k, d) : d);
  return {
    passwordMinLength: get('PASSWORD_MIN_LENGTH', 10),
    sessionTtlSeconds: get('SESSION_TTL_HOURS', SESSION_TTL_SECONDS / 3600) * 3600,
    idleSeconds: get('SESSION_IDLE_MINUTES', 120) * 60,
    maxFailedAttempts: get('LOGIN_MAX_FAILED_ATTEMPTS', LOGIN_MAX_FAILED_ATTEMPTS),
    lockSeconds: get('LOGIN_LOCK_MINUTES', LOGIN_LOCK_SECONDS / 60) * 60,
    // Bot chưa cấu hình thì không bắt buộc (nếu không, không ai liên kết được và mọi người bị chặn).
    twoFactorRoles: telegramReady ? (TWO_FACTOR_GROUPS[get('TWO_FACTOR_REQUIRED', 'SUPER_ADMIN')] || TWO_FACTOR_GROUPS.SUPER_ADMIN) : [],
  };
}

const toUser = (r, { requiredRoles = [] } = {}) => ({
  id: Number(r.id), username: r.username, fullName: r.full_name, role: r.role, faculty: r.faculty || null,
  permissions: permissionsOf(r.role), mustChangePassword: r.must_change_password,
  telegramLinked: Boolean(r.telegram_linked ?? r.telegram_chat_id),
  mustSetupTwoFactor: !(r.telegram_linked ?? r.telegram_chat_id) && requiredRoles.includes(r.role),
});

function createAuthService({ db, configService = null, telegramBot = null, logger = console }) {
  const tgReady = () => Boolean(telegramBot?.enabled);
  const policy = () => securityPolicy(configService, { telegramReady: tgReady() });
  const audit = (c, row) => auditRepository.insert(c, row).catch((err) => logger.warn?.('[auth] ghi nhật ký lỗi:', err.message));

  async function failed(user, { ip, userAgent, reason, username }) {
    const p = policy();
    if (!user) {
      await audit(db, { actorId: null, action: 'LOGIN_FAILED', targetType: 'STAFF', targetId: username, ip, payload: { reason: 'UNKNOWN_USER', ua: shortUa(userAgent) } });
      return;
    }
    const st = await staffRepository.registerFailedLogin(db, user.id, p.maxFailedAttempts, p.lockSeconds);
    const locked = st.locked_until && new Date(st.locked_until) > new Date();
    await audit(db, {
      actorId: user.id, action: locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED', targetType: 'STAFF', targetId: user.id, ip,
      payload: { reason, ua: shortUa(userAgent), ...(locked ? { lockedMinutes: Math.round(p.lockSeconds / 60) } : {}) },
    });
    if (locked) throw new HttpError(423, lockedMessage(Math.round(p.lockSeconds / 60)));
  }

  async function issueTrustedDevice(staffId, { ip, userAgent }) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.query(
      `INSERT INTO trusted_devices (staff_id, token_hash, label, ip, expires_at) VALUES (?, ?, ?, ?, now() + make_interval(days => ?))`,
      [staffId, sha256(`device:${token}`), deviceLabel(userAgent), ip || null, TRUSTED_DEVICE_DAYS],
    );
    return token;
  }

  async function startSession(user, { ip, userAgent, method, remember = false }) {
    const p = policy();
    await staffRepository.update(db, user.id, { failed_login_attempts: 0, locked_until: null, last_login_at: NOW });
    const newIp = ip ? !(await sessionRepository.seenIp(db, user.id, ip).catch(() => true)) : false;
    const token = crypto.randomBytes(32).toString('hex');
    const s = await sessionRepository.insert(db, { tokenHash: sha256(token), staffId: user.id, role: user.role, ttlSeconds: p.sessionTtlSeconds, ip, userAgent });
    await audit(db, { actorId: user.id, action: 'LOGIN_SUCCESS', targetType: 'STAFF', targetId: user.id, ip, payload: { method, newIp, device: deviceLabel(userAgent), ua: shortUa(userAgent) } });
    const out = { token, expiresAt: s.expires_at, user: toUser(user, { requiredRoles: p.twoFactorRoles }) };
    if (remember) out.deviceToken = await issueTrustedDevice(user.id, { ip, userAgent });
    return out;
  }

  async function trustedDeviceValid(staffId, deviceToken) {
    if (!deviceToken || !/^[a-f0-9]{64}$/.test(deviceToken)) return false;
    const { rowCount } = await db.query(
      'UPDATE trusted_devices SET last_used_at = now() WHERE staff_id = ? AND token_hash = ? AND expires_at > now()',
      [staffId, sha256(`device:${deviceToken}`)],
    );
    return rowCount > 0;
  }

  /** Gửi mã + nút duyệt vào Telegram của cán bộ; trả mã phiên xác nhận. */
  async function createTelegramChallenge(user, { ip, userAgent, remember }) {
    const id = crypto.randomUUID();
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await db.query(
      `INSERT INTO login_challenges (id, staff_id, code_hash, remember, ip, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, now() + make_interval(secs => ?))`,
      [id, user.id, sha256(`login:${id}:${code}`), Boolean(remember), ip || null, shortUa(userAgent), CHALLENGE_TTL_SECONDS],
    );
    const time = new Date().toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
    const text = `🔐 Mã đăng nhập HHT Tuyển sinh: ${code}\n\nTài khoản: ${user.username} (${user.full_name})\nThiết bị: ${deviceLabel(userAgent)}\nIP: ${ip || 'không rõ'} · lúc ${time}\n\nMã hết hạn sau 5 phút. Không cho ai biết mã này. Nếu KHÔNG phải bạn đang đăng nhập, bấm "Không phải tôi" để khóa tài khoản.`;
    try {
      const msg = await telegramBot.sendMessage(user.telegram_chat_id, text, {
        reply_markup: { inline_keyboard: [[{ text: '✅ Đúng là tôi', callback_data: `ok:${id}` }, { text: '🚫 Không phải tôi', callback_data: `no:${id}` }]] },
      });
      await db.query('UPDATE login_challenges SET telegram_message_id = ? WHERE id = ?', [msg?.message_id || null, id]);
    } catch (err) {
      logger.warn?.('[auth] gửi mã Telegram lỗi:', err.message);
      return { id, sent: false };
    }
    return { id, sent: true };
  }

  async function login({ username, password, ip, userAgent, deviceToken = null, remember = false }) {
    const p = policy();
    const user = await staffRepository.findByUsername(db, username);
    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      await failed(null, { ip, userAgent, username });
      throw new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu');
    }
    if (!user.is_active) throw new HttpError(403, 'Tài khoản đã bị vô hiệu hóa');
    if (user.locked_until && new Date(user.locked_until) > new Date()) throw new HttpError(423, lockedMessage(Math.round(p.lockSeconds / 60)));
    if (!(await bcrypt.compare(password, user.password_hash))) {
      await failed(user, { ip, userAgent, reason: 'WRONG_PASSWORD' });
      throw new HttpError(401, 'Sai tên đăng nhập hoặc mật khẩu');
    }
    if (user.telegram_chat_id && tgReady()) {
      if (await trustedDeviceValid(user.id, deviceToken)) return startSession(user, { ip, userAgent, method: 'TRUSTED_DEVICE' });
      const ch = await createTelegramChallenge(user, { ip, userAgent, remember });
      return {
        twoFactorRequired: true, method: 'TELEGRAM', challenge: ch.id, telegramSent: ch.sent,
        telegramUsername: user.telegram_username || null, expiresInSeconds: CHALLENGE_TTL_SECONDS,
      };
    }
    return startSession(user, { ip, userAgent, method: 'PASSWORD', remember: false });
  }

  /** Lấy phiên xác nhận còn hiệu lực (khóa dòng). */
  async function lockChallenge(c, id) {
    if (!/^[0-9a-f-]{36}$/.test(String(id || ''))) return null;
    const { rows } = await c.query('SELECT * FROM login_challenges WHERE id = ? FOR UPDATE', [id]);
    const ch = rows[0];
    if (!ch || ch.status === 'USED' || new Date(ch.expires_at) < new Date()) return null;
    return ch;
  }

  /** Nhập mã 6 số từ Telegram, hoặc 1 mã dự phòng. */
  async function loginSecondFactor({ challenge, code, ip, userAgent }) {
    const raw = String(code || '').trim();
    const r = await db.withTransaction(async (c) => {
      const ch = await lockChallenge(c, challenge);
      if (!ch) throw new HttpError(401, 'Mã đã hết hạn, vui lòng đăng nhập lại');
      if (ch.status === 'DENIED') throw new HttpError(403, 'Lần đăng nhập này đã bị chặn từ Telegram');
      const user = await staffRepository.findByIdForUpdate(c, ch.staff_id);
      if (!user || !user.is_active) throw new HttpError(401, 'Mã đã hết hạn, vui lòng đăng nhập lại');
      if (ch.attempts >= CHALLENGE_MAX_ATTEMPTS) throw new HttpError(401, 'Nhập sai quá nhiều lần, vui lòng đăng nhập lại');
      const digits = raw.replace(/\s/g, '');
      if (/^\d{6}$/.test(digits) && crypto.timingSafeEqual(Buffer.from(sha256(`login:${ch.id}:${digits}`)), Buffer.from(ch.code_hash))) {
        await c.query("UPDATE login_challenges SET status = 'USED', decided_at = now() WHERE id = ?", [ch.id]);
        return { user, ch, method: 'TELEGRAM_CODE' };
      }
      const h = recoveryHash(raw);
      const hashes = user.totp_recovery_hashes || [];
      if (!/^\d{6}$/.test(digits) && hashes.includes(h)) {
        await staffRepository.update(c, user.id, { totp_recovery_hashes: hashes.filter((x) => x !== h) });
        await c.query("UPDATE login_challenges SET status = 'USED', decided_at = now() WHERE id = ?", [ch.id]);
        return { user, ch, method: 'RECOVERY_CODE', left: hashes.length - 1 };
      }
      await c.query('UPDATE login_challenges SET attempts = attempts + 1 WHERE id = ?', [ch.id]);
      return { user, ch, method: null };
    });
    if (!r.method) {
      await failed(r.user, { ip, userAgent, reason: 'WRONG_2FA_CODE' });
      throw new HttpError(401, 'Mã xác nhận không đúng');
    }
    const out = await startSession(r.user, { ip, userAgent, method: r.method, remember: r.ch.remember });
    if (r.method === 'RECOVERY_CODE') out.recoveryCodesLeft = r.left;
    markTelegramMessage(r.ch, '✅ Đã đăng nhập (nhập mã trên trang).');
    return out;
  }

  /** Trang đăng nhập hỏi định kỳ: cán bộ đã bấm "Đúng là tôi" trên Telegram chưa? */
  async function pollChallenge({ challenge, ip, userAgent }) {
    const r = await db.withTransaction(async (c) => {
      const ch = await lockChallenge(c, challenge);
      if (!ch) return { expired: true };
      if (ch.status === 'DENIED') return { denied: true };
      if (ch.status !== 'APPROVED') return { pending: true };
      await c.query("UPDATE login_challenges SET status = 'USED' WHERE id = ?", [ch.id]);
      const user = await staffRepository.findByIdForUpdate(c, ch.staff_id);
      return { user, ch };
    });
    if (!r.user) return r;
    if (!r.user.is_active) return { expired: true };
    return startSession(r.user, { ip, userAgent, method: 'TELEGRAM_APPROVE', remember: r.ch.remember });
  }

  function markTelegramMessage(ch, text) {
    if (!ch.telegram_message_id || !tgReady()) return;
    db.query('SELECT telegram_chat_id FROM staff WHERE id = ?', [ch.staff_id])
      .then(({ rows }) => rows[0]?.telegram_chat_id && telegramBot.editMessage(rows[0].telegram_chat_id, ch.telegram_message_id, text))
      .catch(() => {});
  }

  /** Bấm nút trong Telegram. Chỉ đúng người đã liên kết (from.id) mới duyệt/chặn được. */
  async function handleTelegramCallback({ data, fromId }) {
    const m = /^(ok|no):([0-9a-f-]{36})$/.exec(String(data || ''));
    if (!m) return { toast: 'Thao tác không hợp lệ' };
    const [, act, id] = m;
    return db.withTransaction(async (c) => {
      const ch = await lockChallenge(c, id);
      if (!ch || ch.status !== 'PENDING') return { toast: 'Yêu cầu này đã hết hạn hoặc đã xử lý', edit: '⌛ Yêu cầu đăng nhập này đã hết hạn hoặc đã được xử lý.' };
      const { rows } = await c.query('SELECT id, username, full_name, telegram_chat_id FROM staff WHERE id = ?', [ch.staff_id]);
      const user = rows[0];
      if (!user || String(user.telegram_chat_id) !== String(fromId)) return { toast: 'Bạn không có quyền xử lý yêu cầu này' };
      if (act === 'ok') {
        await c.query("UPDATE login_challenges SET status = 'APPROVED', decided_at = now() WHERE id = ?", [id]);
        return { toast: 'Đã xác nhận, trang sẽ tự đăng nhập', edit: `✅ Đã xác nhận đăng nhập tài khoản ${user.username} (IP ${ch.ip || '?'}).` };
      }
      // "Không phải tôi": chặn lần này, khóa tài khoản, đăng xuất mọi nơi, báo Quản trị ngay (nhật ký -> Telegram).
      await c.query("UPDATE login_challenges SET status = 'DENIED', decided_at = now() WHERE id = ?", [id]);
      await c.query('UPDATE staff SET locked_until = now() + make_interval(mins => ?) WHERE id = ?', [DENY_LOCK_MINUTES, user.id]);
      await sessionRepository.removeAllForStaff(c, user.id);
      await auditRepository.insert(c, { actorId: user.id, action: 'LOGIN_DENIED', targetType: 'STAFF', targetId: user.id, ip: ch.ip, payload: { device: deviceLabel(ch.user_agent), lockedMinutes: DENY_LOCK_MINUTES } });
      return {
        toast: 'Đã chặn và khóa tài khoản',
        edit: `🚫 Đã CHẶN lần đăng nhập từ IP ${ch.ip || '?'}. Tài khoản ${user.username} tạm khóa ${DENY_LOCK_MINUTES} phút và đã đăng xuất khỏi mọi thiết bị.\n\nMật khẩu của bạn có thể đã bị lộ: sau khi hết khóa hãy đổi mật khẩu ngay (hoặc nhờ Quản trị cấp mật khẩu mới).`,
      };
    });
  }

  // ---------- Liên kết Telegram ----------
  async function startTelegramLink({ actor }) {
    if (!tgReady()) throw new HttpError(400, 'Hệ thống chưa cấu hình bot Telegram (ALERT_TELEGRAM_BOT_TOKEN). Liên hệ Quản trị.');
    const code = crypto.randomBytes(9).toString('base64url'); // 12 ký tự, dùng được trong t.me/...?start=
    await db.query('DELETE FROM telegram_link_codes WHERE staff_id = ? OR expires_at < now()', [actor.id]);
    await db.query('INSERT INTO telegram_link_codes (code_hash, staff_id, expires_at) VALUES (?, ?, now() + make_interval(secs => ?))', [sha256(`link:${code}`), actor.id, LINK_CODE_TTL_SECONDS]);
    const bot = await telegramBot.botUsername();
    return { botUsername: bot, deepLink: `https://t.me/${bot}?start=${code}`, code, expiresInSeconds: LINK_CODE_TTL_SECONDS };
  }

  /** Bot nhận "/start <mã>" trong chat riêng. Trả câu bot sẽ trả lời. */
  async function handleTelegramStart({ code, chatId, from }) {
    if (!code) return 'Xin chào! Đây là bot bảo mật của HHT Tuyển sinh. Để nhận mã đăng nhập, vào Trang quản trị › Bảo mật tài khoản › Liên kết Telegram.';
    const r = await db.withTransaction(async (c) => {
      const { rows } = await c.query('DELETE FROM telegram_link_codes WHERE code_hash = ? AND expires_at > now() RETURNING staff_id', [sha256(`link:${code}`)]);
      if (!rows[0]) return null;
      const u = await staffRepository.findByIdForUpdate(c, rows[0].staff_id);
      if (!u || !u.is_active) return null;
      const handle = from.username ? `@${from.username}` : [from.first_name, from.last_name].filter(Boolean).join(' ') || null;
      await staffRepository.update(c, u.id, { telegram_chat_id: chatId, telegram_username: handle, telegram_linked_at: NOW });
      await auditRepository.insert(c, { actorId: u.id, action: 'TELEGRAM_LINK', targetType: 'STAFF', targetId: u.id, payload: { telegram: handle } });
      return u;
    });
    if (!r) return 'Mã liên kết không đúng hoặc đã hết hạn (10 phút). Vào Trang quản trị › Bảo mật tài khoản để lấy đường dẫn mới.';
    return `✅ Đã liên kết Telegram với tài khoản ${r.username} (${r.full_name}).\n\nTừ nay khi đăng nhập trên máy lạ, mã xác nhận sẽ gửi vào đây. Quay lại trang quản trị để lưu mã dự phòng.`;
  }

  async function securityStatus(actor) {
    const { rows } = await db.query(
      'SELECT telegram_chat_id IS NOT NULL AS linked, telegram_username, telegram_linked_at, cardinality(totp_recovery_hashes) AS left FROM staff WHERE id = ?', [actor.id],
    );
    const d = await db.query('SELECT id, label, ip, created_at, last_used_at, expires_at FROM trusted_devices WHERE staff_id = ? AND expires_at > now() ORDER BY last_used_at DESC', [actor.id]);
    return {
      botConfigured: tgReady(), telegramLinked: Boolean(rows[0]?.linked), telegramUsername: rows[0]?.telegram_username || null,
      telegramLinkedAt: rows[0]?.telegram_linked_at || null, recoveryCodesLeft: Number(rows[0]?.left || 0),
      required: policy().twoFactorRoles.includes(actor.role), trustedDevices: d.rows,
    };
  }

  /** Tạo (lại) 8 mã dự phòng – cần mật khẩu, trừ ngay sau khi vừa liên kết (trong 10 phút, chưa có mã nào). */
  async function regenerateRecoveryCodes({ actor, password, ip }) {
    return db.withTransaction(async (c) => {
      const u = await staffRepository.findByIdForUpdate(c, actor.id);
      if (!u.telegram_chat_id) throw new HttpError(400, 'Chưa liên kết Telegram');
      const fresh = !u.totp_recovery_hashes?.length && u.telegram_linked_at && Date.now() - new Date(u.telegram_linked_at).getTime() < LINK_CODE_TTL_SECONDS * 1000;
      if (!fresh && !(await bcrypt.compare(String(password || ''), u.password_hash))) throw new HttpError(400, 'Mật khẩu không đúng');
      const codes = generateRecoveryCodes();
      await staffRepository.update(c, actor.id, { totp_recovery_hashes: codes.map(recoveryHash) });
      await auditRepository.insert(c, { actorId: actor.id, action: 'TWOFA_RECOVERY_REGENERATE', targetType: 'STAFF', targetId: actor.id, ip });
      return { recoveryCodes: codes };
    });
  }

  async function unlinkTelegram({ actor, password, ip }) {
    if (policy().twoFactorRoles.includes(actor.role)) throw new HttpError(403, 'Tài khoản của bạn bắt buộc xác nhận qua Telegram, không hủy liên kết được (có thể liên kết lại sang Telegram khác)');
    return db.withTransaction(async (c) => {
      const u = await staffRepository.findByIdForUpdate(c, actor.id);
      if (!(await bcrypt.compare(String(password || ''), u.password_hash))) throw new HttpError(400, 'Mật khẩu không đúng');
      await staffRepository.update(c, actor.id, { telegram_chat_id: null, telegram_username: null, telegram_linked_at: null, totp_recovery_hashes: [] });
      await c.query('DELETE FROM trusted_devices WHERE staff_id = ?', [actor.id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'TELEGRAM_UNLINK', targetType: 'STAFF', targetId: actor.id, ip });
      return { ok: true };
    });
  }

  async function forgetDevices({ actor, ip, deviceId = null }) {
    const { rowCount } = deviceId
      ? await db.query('DELETE FROM trusted_devices WHERE staff_id = ? AND id = ?', [actor.id, deviceId])
      : await db.query('DELETE FROM trusted_devices WHERE staff_id = ?', [actor.id]);
    await audit(db, { actorId: actor.id, action: 'DEVICES_FORGET', targetType: 'STAFF', targetId: actor.id, ip, payload: { count: rowCount } });
    return { removed: rowCount };
  }

  /**
   * ctx {userAgent, ip}: có thì kiểm tra phiên đang dùng đúng trình duyệt đã đăng nhập (SESSION_BIND_BROWSER).
   * Mã phiên bị lấy cắp (XSS, máy nhiễm mã độc, chép từ máy khác) dùng ở trình duyệt/hệ điều hành khác
   * -> hủy phiên ngay + cảnh báo Telegram. So theo "loại trình duyệt + hệ điều hành" nên trình duyệt tự cập nhật
   * phiên bản giữa chừng không bị đăng xuất nhầm.
   */
  async function resolveToken(token, ctx = null) {
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const p = policy();
    const r = await sessionRepository.touchValid(db, sha256(token), p.idleSeconds || null);
    if (!r) return null;
    if (ctx && r.session_ua && configService?.getOr?.('SESSION_BIND_BROWSER', true) !== false
        && deviceLabel(ctx.userAgent) !== deviceLabel(r.session_ua)) {
      await sessionRepository.remove(db, sha256(token));
      await auditRepository.insert(db, {
        actorId: r.id, action: 'SESSION_HIJACK', targetType: 'STAFF', targetId: r.id, ip: ctx.ip,
        payload: { loginDevice: deviceLabel(r.session_ua), usedDevice: deviceLabel(ctx.userAgent), loginIp: r.session_ip, usedIp: ctx.ip },
      });
      logger?.warn?.(`[auth] hủy phiên của ${r.username}: dùng ở ${deviceLabel(ctx.userAgent)} (đăng nhập ở ${deviceLabel(r.session_ua)})`);
      return null;
    }
    return toUser(r, { requiredRoles: p.twoFactorRoles });
  }

  const logout = (token) => (token ? sessionRepository.remove(db, sha256(token)) : null);

  async function changePassword({ actor, token, currentPassword, newPassword, ip }) {
    assertStrongPassword(newPassword, actor.username, policy().passwordMinLength);
    return db.withTransaction(async (c) => {
      const u = await staffRepository.findByIdForUpdate(c, actor.id);
      if (!(await bcrypt.compare(currentPassword, u.password_hash))) throw new HttpError(400, 'Mật khẩu hiện tại không đúng');
      if (await bcrypt.compare(newPassword, u.password_hash)) throw new HttpError(400, 'Mật khẩu mới phải khác mật khẩu cũ');
      await staffRepository.update(c, actor.id, { password_hash: await bcrypt.hash(newPassword, BCRYPT_ROUNDS), must_change_password: false, password_changed_at: NOW });
      // Đăng xuất mọi phiên khác + quên các máy đã nhớ (đề phòng mật khẩu cũ đã lộ)
      await sessionRepository.removeAllForStaff(c, actor.id, sha256(token));
      await c.query('DELETE FROM trusted_devices WHERE staff_id = ?', [actor.id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'PASSWORD_CHANGE', targetType: 'STAFF', targetId: actor.id, ip });
      return { ok: true };
    });
  }

  const purge = async () => {
    await sessionRepository.removeExpired(db);
    await db.query("DELETE FROM login_challenges WHERE expires_at < now() - interval '1 day'");
    await db.query('DELETE FROM telegram_link_codes WHERE expires_at < now()');
    await db.query('DELETE FROM trusted_devices WHERE expires_at < now()');
  };

  return {
    login, loginSecondFactor, pollChallenge, resolveToken, logout, changePassword, policy,
    startTelegramLink, handleTelegramStart, handleTelegramCallback, securityStatus, regenerateRecoveryCodes, unlinkTelegram, forgetDevices,
    purgeExpiredSessions: purge,
  };
}

module.exports = { createAuthService, securityPolicy, deviceLabel, TWO_FACTOR_GROUPS, SESSION_TTL_SECONDS, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCK_SECONDS, BCRYPT_ROUNDS };
