'use strict';
/**
 * Mã QR theo kênh: Phòng Tuyển sinh tạo một đường dẫn ngắn /q/<mã> cho từng tờ rơi, băng rôn, bài Facebook, nhóm Zalo…
 *   - quét/bấm: đếm lượt (theo ngày) rồi chuyển tới trang đích kèm ?utm_source=qr-<mã>;
 *   - trình duyệt giữ nguồn đó 30 ngày (apiClient) nên mọi đăng ký xét tuyển / đặt lịch / câu hỏi / đăng ký sự kiện
 *     sau đó đều ghi source = 'qr-<mã>' -> biết chính xác kênh nào mang lại thí sinh.
 * Không lưu IP hay thông tin người quét.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');

const CHANNELS = Object.freeze({
  FLYER: 'Tờ rơi', BANNER: 'Băng rôn / poster', FACEBOOK: 'Facebook', ZALO: 'Zalo', TIKTOK: 'TikTok',
  SCHOOL: 'Trường THCS/THPT', EVENT: 'Ngày hội / sự kiện', OTHER: 'Khác',
});
const CODE_RE = /^[a-z0-9][a-z0-9-]{1,35}$/;
const TARGET_RE = /^\/[A-Za-z0-9._\-/]{0,120}(\?[A-Za-z0-9=&._%\-,]{0,80})?(#[A-Za-z0-9_-]{0,40})?$/;
const BOT_RE = /bot|crawl|spider|facebookexternalhit|zalo.*(preview|link)|whatsapp|telegram|slurp|preview/i;
const slugify = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '');
const sourceOf = (code) => `qr-${code}`;

function createTrackingLinkService({ db, broadcast = () => {}, logger = console }) {
  /** Đường dẫn đích + nguồn (chèn trước #). */
  function destination(target, code) {
    const [pathQ, hash = ''] = String(target || '/').split('#');
    const sep = pathQ.includes('?') ? '&' : '?';
    return `${pathQ}${sep}utm_source=${encodeURIComponent(sourceOf(code))}${hash ? `#${hash}` : ''}`;
  }

  /** Lượt quét /q/:code -> trả về URL chuyển tiếp (mã sai/đã tắt -> trang chủ). */
  async function hit(code, { userAgent = '' } = {}) {
    const c = String(code || '').toLowerCase();
    if (!CODE_RE.test(c)) return '/';
    const { rows } = await db.query('SELECT id, target_path, is_active FROM tracking_links WHERE code = ?', [c]);
    const link = rows[0];
    if (!link || !link.is_active) return '/';
    if (!BOT_RE.test(userAgent)) {
      // Đếm không được làm chậm hay làm hỏng việc chuyển trang.
      db.query(`WITH u AS (UPDATE tracking_links SET scans = scans + 1, last_scan_at = now() WHERE id = ? RETURNING id)
                INSERT INTO tracking_link_daily (link_id, day, scans) SELECT id, (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, 1 FROM u
                ON CONFLICT (link_id, day) DO UPDATE SET scans = tracking_link_daily.scans + 1`, [link.id])
        .catch((err) => logger.warn('[qr] không đếm được lượt quét:', err.message));
    }
    return destination(link.target_path, c);
  }

  async function list() {
    const { rows } = await db.query(
      `SELECT l.*,
              COALESCE((SELECT SUM(d.scans) FROM tracking_link_daily d WHERE d.link_id = l.id AND d.day > (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - 7), 0)::int AS scans7d,
              (SELECT COUNT(*)::int FROM online_registrations r WHERE r.source = 'qr-' || l.code) AS registrations,
              (SELECT COUNT(*)::int FROM appointments a WHERE a.source = 'qr-' || l.code) AS appointments,
              (SELECT COUNT(*)::int FROM handoff_requests h WHERE h.source = 'qr-' || l.code) AS consults,
              (SELECT COUNT(*)::int FROM event_registrations e WHERE e.source = 'qr-' || l.code) AS events
         FROM tracking_links l ORDER BY l.is_active DESC, l.created_at DESC LIMIT 500`,
    );
    return rows.map((r) => {
      const actions = r.registrations + r.appointments + r.consults + r.events;
      return { ...r, actions, conversion: r.scans ? Math.round((actions / r.scans) * 1000) / 10 : null };
    });
  }

  async function daily(id, days = 30) {
    const { rows } = await db.query(
      `SELECT to_char(g::date, 'YYYY-MM-DD') AS day, COALESCE(d.scans, 0)::int AS scans
         FROM generate_series((now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - (? - 1), (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, interval '1 day') g
         LEFT JOIN tracking_link_daily d ON d.link_id = ? AND d.day = g::date ORDER BY 1`, [days, id]);
    return rows;
  }

  function clean(input, { isNew }) {
    const name = String(input.name || '').trim();
    if (name.length < 2) throw new HttpError(400, 'Tên kênh cần ít nhất 2 ký tự');
    const code = isNew ? (String(input.code || '').trim().toLowerCase() || slugify(name)) : null;
    if (isNew && !CODE_RE.test(code)) throw new HttpError(400, 'Mã đường dẫn chỉ gồm chữ thường không dấu, số và dấu gạch ngang (2–36 ký tự)');
    const target = String(input.targetPath || '/').trim() || '/';
    if (!TARGET_RE.test(target) || target.startsWith('//')) throw new HttpError(400, 'Trang đích phải là một trang trong website, ví dụ /nganh.html');
    return {
      code, name, channel: CHANNELS[input.channel] ? input.channel : 'OTHER', targetPath: target,
      note: String(input.note || '').trim().slice(0, 500), isActive: input.isActive !== false,
    };
  }

  async function save(id, input, { actor, ip }) {
    const x = clean(input, { isNew: !id });
    const row = await db.withTransaction(async (c) => {
      let r;
      if (id) {
        ({ rows: [r] } = await c.query(
          `UPDATE tracking_links SET name = ?, channel = ?, target_path = ?, note = ?, is_active = ?, updated_at = now() WHERE id = ? RETURNING *`,
          [x.name, x.channel, x.targetPath, x.note, x.isActive, id]));
        if (!r) throw new HttpError(404, 'Không tìm thấy mã QR');
      } else {
        const { rows: dup } = await c.query('SELECT name FROM tracking_links WHERE code = ?', [x.code]);
        if (dup[0]) throw new HttpError(409, `Mã "${x.code}" đã dùng cho kênh "${dup[0].name}", hãy đặt mã khác`);
        ({ rows: [r] } = await c.query(
          `INSERT INTO tracking_links (code, name, channel, target_path, note, is_active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
          [x.code, x.name, x.channel, x.targetPath, x.note, x.isActive, actor.id]));
      }
      await auditRepository.insert(c, { actorId: actor.id, action: id ? 'QR_LINK_UPDATED' : 'QR_LINK_CREATED', targetType: 'TRACKING_LINK', targetId: String(r.id), ip, payload: { code: r.code, name: x.name } });
      return r;
    });
    broadcast('QR_LINKS_UPDATED', { id: Number(row.id) });
    return row;
  }

  async function remove(id, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows } = await c.query('SELECT code, scans FROM tracking_links WHERE id = ?', [id]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy mã QR');
      if (rows[0].scans > 0) throw new HttpError(409, 'Mã QR đã có lượt quét: hãy "Tắt" thay vì xóa để giữ số liệu');
      await c.query('DELETE FROM tracking_links WHERE id = ?', [id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'QR_LINK_DELETED', targetType: 'TRACKING_LINK', targetId: String(id), ip, payload: { code: rows[0].code } });
    });
    broadcast('QR_LINKS_UPDATED', { id: Number(id) });
    return { deleted: true };
  }

  /** Tên kênh cho báo cáo nguồn: 'qr-to-roi-thcs' -> 'Tờ rơi THCS Tây Mỗ'. */
  async function labels() {
    const { rows } = await db.query('SELECT code, name, channel FROM tracking_links');
    return Object.fromEntries(rows.map((r) => [sourceOf(r.code), `QR · ${r.name}`]));
  }

  return { hit, list, daily, save, remove, labels, destination, slugify, CHANNELS };
}

module.exports = { createTrackingLinkService, CHANNELS, sourceOf };
