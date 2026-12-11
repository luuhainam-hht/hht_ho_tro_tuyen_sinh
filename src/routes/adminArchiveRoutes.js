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

const TABLES = ['majors', 'major_programs', 'admission_levels', 'admission_items', 'enrollment_fee_items', 'faq_entries', 'news_posts',
  'site_contents', 'contact_cards', 'recommend_questions', 'holidays'];

module.exports = function adminArchiveRoutes({ db }) {
  const r = express.Router();
  r.use(requirePermission('LEADER_REPORT'));
  r.get('/revisions', ah(async (req, res) => {
    const table = v.oneOf(req.query, 'table', TABLES);
    const key = v.str(req.query, 'key', { max: 100 });
    const limit = v.int(req.query, 'size', { min: 1, max: 200 }) ?? 50;
    const conds = []; const args = [];
    if (table) { conds.push('table_name = ?'); args.push(table); }
    if (key) { conds.push('row_key = ?'); args.push(key); }
    const { rows } = await db.query(
      `SELECT id, table_name, row_key, op, changed, old_data, created_at FROM data_revisions
        ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ?`, [...args, limit],
    );
    res.json({ items: rows, tables: TABLES });
  }));
  r.get('/messages', ah(async (req, res) => {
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
  r.get('/handoffs/:id/history', ah(async (req, res) => {
    const { rows } = await db.query(
      `SELECT h.from_status, h.to_status, h.note, h.created_at, a.full_name AS from_staff_name, b.full_name AS to_staff_name
         FROM handoff_history h LEFT JOIN staff a ON a.id = h.from_staff LEFT JOIN staff b ON b.id = h.to_staff
        WHERE h.handoff_id = ? ORDER BY h.created_at, h.id`, [v.idParam(req.params)],
    );
    res.json({ items: rows });
  }));
  return r;
};
