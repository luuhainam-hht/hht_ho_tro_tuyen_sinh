'use strict';
/**
 * Dữ liệu lưu trữ (chỉ đọc, Quản trị hệ thống + Phòng Tuyển sinh + Lãnh đạo):
 *   GET /revisions?table=&key=   lịch sử bản cũ của ngành, hệ, mục hồ sơ, kinh phí, hỏi đáp, tin tức, thẻ cán bộ, câu khảo sát…
 *   GET /messages?status=&channel=&phone=   nhật ký tin Zalo/SMS (đối soát chi phí, "không nhận được mã")
 *   GET /handoffs/:id/history    lịch sử giao/chuyển một câu hỏi chờ cán bộ
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');

/** Bảng có lưu bản cũ -> cột khóa (đúng tham số trigger hht_keep_revision). */
const KEY_OF = {
  majors: 'code', major_programs: 'id', admission_levels: 'code', admission_items: 'id', enrollment_fee_items: 'id', faq_entries: 'id', news_posts: 'id',
  site_contents: 'key', contact_cards: 'id', recommend_questions: 'id', holidays: 'day', admission_events: 'id', faculty_profiles: 'name', tracking_links: 'id',
};
const TABLES = Object.keys(KEY_OF);
/** Sau khi khôi phục: phát sự kiện để bộ nhớ đệm (hệ, chữ trang, câu khảo sát…) và các trang quản trị đang mở tự tải lại. */
const EVENT_OF = {
  admission_levels: 'LEVELS_UPDATED', site_contents: 'SITE_CONTENT_UPDATED', recommend_questions: 'RECOMMEND_QUESTIONS_UPDATED',
  majors: 'MAJORS_UPDATED', major_programs: 'MAJORS_UPDATED', faq_entries: 'FAQ_UPDATED', news_posts: 'NEWS_UPDATED',
};
const SAFE_IDENT = /^[a-z_][a-z0-9_]*$/;

/**
 * Khôi phục một bản cũ: dòng còn -> ghi đè các cột về giá trị cũ; dòng đã bị xóa -> thêm lại.
 * Chính lần khôi phục cũng sinh một bản cũ mới (trigger) nên luôn "hoàn tác" được lần khôi phục.
 */
async function restoreRevision(db, id, { actorId = null, ip = null } = {}) {
  return db.withTransaction(async (c) => {
    const { rows } = await c.query('SELECT * FROM data_revisions WHERE id = ?', [id]);
    const rev = rows[0];
    if (!rev) throw new HttpError(404, 'Không tìm thấy bản lưu');
    const key = KEY_OF[rev.table_name];
    if (!key) throw new HttpError(400, 'Bảng này không hỗ trợ khôi phục');
    const t = rev.table_name;
    const { rows: colRows } = await c.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?', [t],
    );
    const exists = new Set(colRows.map((x) => x.column_name));
    const cols = Object.keys(rev.old_data).filter((k) => k !== key && exists.has(k) && SAFE_IDENT.test(k));
    if (!cols.length) throw new HttpError(400, 'Bản lưu không có dữ liệu để khôi phục');
    const list = cols.map((k) => `"${k}"`).join(', ');
    const { rows: cur } = await c.query(`SELECT 1 FROM "${t}" WHERE "${key}"::text = ? FOR UPDATE`, [rev.row_key]);
    let mode;
    if (cur[0]) {
      await c.query(`UPDATE "${t}" SET (${list}) = (SELECT ${list} FROM jsonb_populate_record(NULL::"${t}", ?::jsonb)) WHERE "${key}"::text = ?`,
        [JSON.stringify(rev.old_data), rev.row_key]);
      mode = 'UPDATE';
    } else {
      const data = { ...rev.old_data, [key]: rev.old_data[key] ?? rev.row_key };
      await c.query(`INSERT INTO "${t}" ("${key}", ${list}) SELECT "${key}", ${list} FROM jsonb_populate_record(NULL::"${t}", ?::jsonb)`, [JSON.stringify(data)]);
      mode = 'INSERT';
    }
    await auditRepository.insert(c, { actorId, action: 'REVISION_RESTORED', targetType: 'REVISION', targetId: String(id), ip, payload: { table: t, key: rev.row_key, mode } });
    return { restored: true, table: t, key: rev.row_key, mode };
  });
}

const adminArchiveRoutes = function adminArchiveRoutes({ db, backupService, broadcast = () => {}, refreshMajors }) {
  const r = express.Router();
  const read = requirePermission('LEADER_REPORT');
  // ----- Sao lưu (chỉ Quản trị hệ thống) -----
  r.get('/backup/info', requirePermission('BACKUP'), ah(async (_req, res) => res.json({ last: await backupService.lastInfo(), telegramReady: backupService.telegramReady() })));
  r.get('/backup/download', requirePermission('BACKUP'), ah(async (req, res) => {
    const withMedia = req.query.media !== '0';
    const b = await backupService.build({ withMedia });
    await auditRepository.insert(db, { actorId: req.user.id, action: 'BACKUP_DOWNLOADED', targetType: 'BACKUP', targetId: withMedia ? 'all' : 'no-media', ip: req.ip, payload: { bytes: b.bytes } });
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${backupService.fileName(b.createdAt, withMedia)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(b.buffer);
  }));
  r.post('/backup/telegram', requirePermission('BACKUP'), ah(async (req, res) => {
    const info = await backupService.nightly({ force: true });
    await auditRepository.insert(db, { actorId: req.user.id, action: 'BACKUP_SENT', targetType: 'BACKUP', targetId: 'telegram', ip: req.ip, payload: { bytes: info.bytes } });
    res.json(info);
  }));
  // ----- Khôi phục bản cũ -----
  r.post('/revisions/:id/restore', requirePermission('REVISION_RESTORE'), ah(async (req, res) => {
    const out = await restoreRevision(db, v.idParam(req.params), { actorId: req.user.id, ip: req.ip });
    if (EVENT_OF[out.table]) broadcast(EVENT_OF[out.table], { restored: true });
    if (out.table === 'majors' || out.table === 'major_programs') await refreshMajors?.().catch(() => {});
    res.json(out);
  }));
  r.get('/revisions', read, ah(async (req, res) => {
    const table = v.oneOf(req.query, 'table', TABLES);
    const key = v.str(req.query, 'key', { max: 100 });
    const limit = v.int(req.query, 'size', { min: 1, max: 200 }) ?? 50;
    const conds = []; const args = [];
    if (table) { conds.push('table_name = ?'); args.push(table); }
    if (key) { conds.push('row_key = ?'); args.push(key); }
    const { rows } = await db.query(
      `SELECT r.id, r.table_name, r.row_key, r.op, r.changed, r.old_data, r.created_at, nx.old_data AS next_data
         FROM data_revisions r
         LEFT JOIN LATERAL (SELECT n.old_data FROM data_revisions n WHERE n.table_name = r.table_name AND n.row_key = r.row_key
                             AND (n.created_at, n.id) > (r.created_at, r.id) ORDER BY n.created_at, n.id LIMIT 1) nx ON TRUE
        ${conds.length ? `WHERE ${conds.map((c) => `r.${c}`).join(' AND ')}` : ''} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`, [...args, limit],
    );
    // Giá trị "mới" của mỗi lần sửa = bản lưu kế tiếp của cùng dòng, hoặc dữ liệu hiện tại nếu đây là lần sửa cuối.
    const need = new Map();
    for (const x of rows) if (x.op === 'UPDATE' && !x.next_data) { if (!need.has(x.table_name)) need.set(x.table_name, new Set()); need.get(x.table_name).add(x.row_key); }
    const current = new Map();
    for (const [t, keys] of need) {
      const { rows: cur } = await db.query(`SELECT "${KEY_OF[t]}"::text AS k, to_jsonb(x) AS d FROM "${t}" x WHERE "${KEY_OF[t]}"::text = ANY(?::text[])`, [[...keys]]);
      for (const c of cur) current.set(`${t}:${c.k}`, c.d);
    }
    const items = rows.map(({ next_data: nextData, ...x }) => {
      const after = nextData || current.get(`${x.table_name}:${x.row_key}`) || null;
      return { ...x, new_data: x.op === 'UPDATE' && after ? Object.fromEntries((x.changed || []).map((k) => [k, after[k] ?? null])) : null };
    });
    res.json({ items, tables: TABLES });
  }));
  r.get('/messages', read, ah(async (req, res) => {
    const conds = []; const args = [];
    const status = v.oneOf(req.query, 'status', ['SENT', 'FAILED']);
    const channel = v.oneOf(req.query, 'channel', ['ZALO', 'SMS']);
    const phone = (v.str(req.query, 'phone', { max: 20 }) || '').replace(/\D/g, '');
    if (status) { conds.push('status = ?'); args.push(status); }
    if (channel) { conds.push('channel = ?'); args.push(channel); }
    if (phone) { conds.push('phone LIKE ?'); args.push(`%${phone}%`); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const { rows } = await db.query(`SELECT * FROM outbound_messages ${where} ORDER BY created_at DESC LIMIT 200`, args);
    const { rows: stats } = await db.query(
      `SELECT channel, purpose, status, COUNT(*)::int AS n FROM outbound_messages
        WHERE created_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh') AT TIME ZONE 'Asia/Ho_Chi_Minh'
        GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
    );
    res.json({ items: rows, thisMonth: stats });
  }));
  r.get('/handoffs/:id/history', read, ah(async (req, res) => {
    const { rows } = await db.query(
      `SELECT h.from_status, h.to_status, h.note, h.created_at, a.full_name AS from_staff_name, b.full_name AS to_staff_name
         FROM handoff_history h LEFT JOIN staff a ON a.id = h.from_staff LEFT JOIN staff b ON b.id = h.to_staff
        WHERE h.handoff_id = ? ORDER BY h.created_at, h.id`, [v.idParam(req.params)],
    );
    res.json({ items: rows });
  }));
  return r;
};
module.exports = Object.assign(adminArchiveRoutes, { restoreRevision, KEY_OF });
