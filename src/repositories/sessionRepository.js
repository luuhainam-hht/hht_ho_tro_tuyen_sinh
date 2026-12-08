'use strict';
async function insert(c, { tokenHash, staffId, role, ttlSeconds, ip, userAgent }) {
  const { rows } = await c.query(
    `INSERT INTO staff_sessions (token_hash, staff_id, role, expires_at, ip, user_agent)
     VALUES (?, ?, ?, now() + make_interval(secs => ?), ?, ?) RETURNING expires_at`,
    [tokenHash, staffId, role, ttlSeconds, ip, userAgent],
  );
  return rows[0];
}

/** Phiên còn hạn + tài khoản còn hoạt động. Vai trò lấy từ bảng staff (đổi vai trò có hiệu lực ngay). */
/** idleSeconds: bỏ máy quá lâu (không gọi API) thì phiên hết hiệu lực dù chưa tới expires_at. */
async function touchValid(c, tokenHash, idleSeconds = null) {
  const { rows } = await c.query(
    `UPDATE staff_sessions s SET last_seen_at = now()
       FROM staff u
      WHERE s.token_hash = ? AND s.expires_at > now() AND u.id = s.staff_id AND u.is_active
        AND (?::int IS NULL OR s.last_seen_at > now() - make_interval(secs => ?::int))
      RETURNING u.id, u.username, u.full_name, u.role, u.faculty, u.must_change_password, u.totp_enabled, (u.telegram_chat_id IS NOT NULL) AS telegram_linked, s.expires_at,
                s.user_agent AS session_ua, s.ip AS session_ip`,
    [tokenHash, idleSeconds, idleSeconds],
  );
  return rows[0] || null;
}

/** Đã từng đăng nhập thành công từ IP này trong 90 ngày chưa (để báo "đăng nhập từ IP mới"). */
async function seenIp(c, staffId, ip) {
  const { rows } = await c.query(
    `SELECT 1 FROM audit_logs WHERE actor_id = ? AND action = 'LOGIN_SUCCESS' AND ip = ? AND created_at > now() - interval '90 days' LIMIT 1`,
    [staffId, ip],
  );
  return rows.length > 0;
}

const remove = (c, tokenHash) => c.query('DELETE FROM staff_sessions WHERE token_hash = ?', [tokenHash]);
const removeAllForStaff = (c, staffId, exceptHash = null) =>
  c.query('DELETE FROM staff_sessions WHERE staff_id = ? AND token_hash IS DISTINCT FROM ?', [staffId, exceptHash]);
const removeExpired = async (c) => (await c.query('DELETE FROM staff_sessions WHERE expires_at <= now()')).rowCount;

/** Phiên đang mở của một cán bộ (lệnh /phien trên Telegram, trang Bảo mật tài khoản). */
async function listForStaff(c, staffId) {
  const { rows } = await c.query(
    `SELECT ip, user_agent, created_at, last_seen_at, expires_at FROM staff_sessions WHERE staff_id = ? AND expires_at > now() ORDER BY last_seen_at DESC LIMIT 20`, [staffId],
  );
  return rows;
}

module.exports = { listForStaff, insert, touchValid, seenIp, remove, removeAllForStaff, removeExpired };
