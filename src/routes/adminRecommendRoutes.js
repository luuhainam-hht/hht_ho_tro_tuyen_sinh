'use strict';
/**
 * Quản lý trang Gợi ý ngành (Phòng Tuyển sinh, Quản trị hệ thống):
 *   - Câu hỏi trắc nghiệm sở thích: thêm/sửa/xóa/ẩn, sắp thứ tự.
 *   - Ưu tiên ngành: đánh dấu "Ưu tiên gợi ý" + mức cộng điểm RECOMMEND_PRIORITY_BOOST; xem chỉ tiêu/suất còn lại từng ngành.
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const { requirePermission } = require('../middleware/auth');
const auditRepository = require('../repositories/auditRepository');

const SETTING_KEYS = ['RECOMMEND_PRIORITY_BOOST', 'RECOMMEND_TOP_N'];

module.exports = function adminRecommendRoutes({ db, configService, recommendQuestionService, quotaService, broadcast }) {
  const r = express.Router();
  r.use(requirePermission('RECOMMEND_MANAGE'));
  const ctx = (req) => ({ actor: req.user, ip: req.ip });

  r.get('/questions', ah(async (_req, res) => res.json({ questions: await recommendQuestionService.listAll(), labels: recommendQuestionService.labels })));
  r.post('/questions', ah(async (req, res) => res.status(201).json({ question: await recommendQuestionService.create(req.body, ctx(req)) })));
  r.put('/questions/:id', ah(async (req, res) => res.json({ question: await recommendQuestionService.update(v.idParam(req.params), req.body, ctx(req)) })));
  r.delete('/questions/:id', ah(async (req, res) => res.json(await recommendQuestionService.remove(v.idParam(req.params), ctx(req)))));

  r.get('/priorities', ah(async (_req, res) => {
    const { rows } = await db.query(
      `SELECT m.code, m.name, m.faculty, m.recommend_priority, m.quota_limit, m.is_active,
              COALESCE((SELECT SUM(COALESCE(p.quota_cs1, 0) + COALESCE(p.quota_cs2, 0) + COALESCE(p.quota_cs3, 0)) FROM major_programs p WHERE p.major_code = m.code), 0)::int AS program_quota
         FROM majors m WHERE m.is_active ORDER BY m.recommend_priority DESC, program_quota DESC, m.name`,
    );
    const st = await quotaService.statusMap(rows.map((m) => m.code));
    res.json({
      majors: rows.map((m) => ({ ...m, quota: st.get(m.code) })),
      settings: configService.list().filter((c) => SETTING_KEYS.includes(c.key)),
    });
  }));
  r.put('/priorities/:code', ah(async (req, res) => {
    const code = v.str(req.params, 'code', { required: true, max: 60 });
    const on = v.bool(req.body, 'priority', { fallback: null });
    if (on === null) throw new HttpError(400, 'Thiếu trạng thái ưu tiên');
    const row = await db.withTransaction(async (c) => {
      const { rows } = await c.query('UPDATE majors SET recommend_priority = ? WHERE code = ? RETURNING code, name, recommend_priority', [on, code]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy ngành');
      await auditRepository.insert(c, { actorId: req.user.id, action: on ? 'RECOMMEND_PRIORITY_ON' : 'RECOMMEND_PRIORITY_OFF', targetType: 'MAJOR', targetId: code, payload: { name: rows[0].name }, ip: req.ip });
      return rows[0];
    });
    broadcast('CATALOG_UPDATED', { type: 'MAJOR', code });
    res.json({ major: row });
  }));
  r.put('/settings/:key', ah(async (req, res) => {
    const key = v.oneOf(req.params, 'key', SETTING_KEYS, { required: true, label: 'Tham số' });
    const row = await configService.update(key, v.str(req.body, 'value', { label: 'Giá trị', max: 100 }) ?? '', { actorId: req.user.id, ip: req.ip });
    res.json({ config: { key: row.key, value: row.value } });
  }));
  return r;
};
