'use strict';
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const auditRepository = require('../repositories/auditRepository');

module.exports = function adminAnalyticsRoutes({ db, analyticsService }) {
  const r = express.Router();
  r.use(requirePermission('ANALYTICS'));
  const range = (req) => ({ from: v.date(req.query, 'from'), to: v.date(req.query, 'to') });
  r.get('/summary', ah(async (req, res) => res.json(await analyticsService.summary(range(req)))));
  r.get('/unanswered', ah(async (req, res) => res.json(await analyticsService.unanswered(range(req)))));
  r.get('/missing-docs', ah(async (req, res) => res.json({ items: await analyticsService.missingDocs(range(req)) })));
  // AI phân tích số liệu (Groq ưu tiên, Gemini dự phòng). refresh=true: bỏ qua bản lưu tạm 10 phút.
  r.post('/ai-insights', ah(async (req, res) => {
    const out = await analyticsService.aiInsights({ from: v.date(req.body, 'from'), to: v.date(req.body, 'to') }, { refresh: req.body?.refresh === true });
    res.json(out);
  }));
  r.get('/export.xlsx', ah(async (req, res) => {
    const buf = await analyticsService.exportXlsx(range(req));
    await auditRepository.insert(db, { actorId: req.user.id, action: 'ANALYTICS_EXPORT', targetType: 'SYSTEM', targetId: 'analytics', payload: range(req), ip: req.ip });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="bao-cao-tu-van-tuyen-sinh.xlsx"');
    res.send(Buffer.from(buf));
  }));
  return r;
};
