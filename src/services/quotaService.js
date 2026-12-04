'use strict';
/**
 * Giới hạn chỉ tiêu nhận hồ sơ theo ngành (majors.quota_limit). Ngành không đặt giới hạn = không chặn.
 * Số đã nhận = lịch hẹn chọn ngành đó đang hiệu lực hoặc đã nộp (BOOKED, CHECKED_IN, COMPLETED).
 *   status:  NONE (không giới hạn) | OK | WARN (còn ≤ ngưỡng báo vàng) | FULL (đã đủ chỉ tiêu)
 * Khi đặt lịch, khóa dòng ngành (FOR UPDATE) rồi mới đếm -> hai thí sinh đặt cùng lúc suất cuối không vượt chỉ tiêu.
 */
const { HttpError } = require('../utils/httpError');

const COUNTED = ['BOOKED', 'CHECKED_IN', 'COMPLETED'];

function classify({ limit, used, warnAt }) {
  if (limit === null || limit === undefined) return { limit: null, used, remaining: null, warnAt, status: 'NONE' };
  const remaining = Math.max(0, limit - used);
  return { limit, used, remaining, warnAt, status: remaining <= 0 ? 'FULL' : remaining <= warnAt ? 'WARN' : 'OK' };
}

function createQuotaService({ db, configService }) {
  const defaultWarn = () => configService.getOr('QUOTA_WARN_THRESHOLD', 10);

  /** Map code -> trạng thái chỉ tiêu (codes = null: mọi ngành). */
  async function statusMap(codes = null, c = db) {
    const { rows } = await c.query(
      `SELECT m.code, m.quota_limit, m.quota_warn_at,
              (SELECT COUNT(*)::int FROM appointments a WHERE a.major_code = m.code AND a.status = ANY(?::text[])) AS used
         FROM majors m WHERE (?::text[] IS NULL OR m.code = ANY(?::text[]))`,
      [COUNTED, codes, codes],
    );
    return new Map(rows.map((r) => [r.code, classify({ limit: r.quota_limit, used: r.used, warnAt: r.quota_warn_at ?? defaultWarn() })]));
  }

  async function statusOf(code) { return (await statusMap([code])).get(code) || null; }

  /** Trong transaction đặt lịch / đổi ngành: chặn khi ngành đã đủ chỉ tiêu. */
  async function assertCanBook(c, majorCode) {
    if (!majorCode) return null;
    const { rows } = await c.query('SELECT code, name, quota_limit, quota_warn_at FROM majors WHERE code = ? FOR UPDATE', [majorCode]);
    const m = rows[0];
    if (!m) throw new HttpError(400, 'Ngành đã chọn không tồn tại');
    if (m.quota_limit === null) return null;
    const { rows: u } = await c.query('SELECT COUNT(*)::int AS n FROM appointments WHERE major_code = ? AND status = ANY(?::text[])', [majorCode, COUNTED]);
    if (u[0].n >= m.quota_limit) {
      throw Object.assign(new HttpError(409, `Ngành ${m.name} đã đủ chỉ tiêu nhận hồ sơ. Bạn có thể chọn ngành khác hoặc gọi hotline để được tư vấn.`), { code: 'QUOTA_FULL' });
    }
    return classify({ limit: m.quota_limit, used: u[0].n + 1, warnAt: m.quota_warn_at ?? defaultWarn() });
  }

  return { statusMap, statusOf, assertCanBook, COUNTED };
}

module.exports = { createQuotaService, classify };
