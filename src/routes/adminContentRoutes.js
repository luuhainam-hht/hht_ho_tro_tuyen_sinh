'use strict';
/**
 * Quản trị các tính năng nâng cấp 12/2026 (mount dưới /api/admin, đã qua requireAuth):
 *   /news          tin tức tuyển sinh (NEWS_MANAGE)
 *   /media         tải ảnh (MEDIA_UPLOAD) – server.js mở body tới 1,2 MB riêng đường này
 *   /site-content  chữ trên các trang công khai (SITE_CONTENT)
 *   /survey        câu hỏi khảo sát gợi ý ngành 2 tầng (SITE_CONTENT)
 *   /consult       phân công tư vấn: hệ tư vấn, số người tối đa, san sẻ tải (CONSULT_MANAGE)
 *   /reports       báo cáo lãnh đạo (LEADER_REPORT)
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { HttpError } = require('../utils/httpError');

const ctx = (req) => ({ actor: req.user, ip: req.ip });

function adminNewsRoutes({ newsService }) {
  const r = express.Router();
  r.use(requirePermission('NEWS_MANAGE'));
  r.get('/', ah(async (req, res) => res.json(await newsService.listAdmin({ status: v.oneOf(req.query, 'status', ['DRAFT', 'PUBLISHED', 'HIDDEN']) }))));
  r.post('/', ah(async (req, res) => res.status(201).json({ post: await newsService.create(req.body, ctx(req)) })));
  r.put('/:id', ah(async (req, res) => res.json({ post: await newsService.update(v.idParam(req.params), req.body, ctx(req)) })));
  r.delete('/:id', ah(async (req, res) => res.json(await newsService.remove(v.idParam(req.params), ctx(req)))));
  return r;
}

function adminMediaRoutes({ mediaService }) {
  const r = express.Router();
  r.use(requirePermission('MEDIA_UPLOAD'));
  r.post('/', ah(async (req, res) => res.status(201).json(await mediaService.upload({
    dataUrl: req.body?.dataUrl, purpose: v.oneOf(req.body, 'purpose', ['GENERAL', 'MAJOR', 'NEWS', 'SITE']) || 'GENERAL', alt: v.str(req.body, 'alt', { max: 200 }) || '',
  }, ctx(req)))));
  return r;
}

function adminSiteContentRoutes({ siteContentService }) {
  const r = express.Router();
  r.use(requirePermission('SITE_CONTENT'));
  r.get('/', (_req, res) => res.json(siteContentService.adminList()));
  r.put('/', ah(async (req, res) => res.json({ content: await siteContentService.save(req.body?.entries, ctx(req)) })));
  return r;
}

/** Câu hỏi nhanh trang chủ theo câu hỏi thực tế: xem xếp hạng, ẩn/hiện câu, chọn chế độ và số câu. */
function adminPopularRoutes({ popularQuestionService, configService }) {
  const r = express.Router();
  r.use(requirePermission('SITE_CONTENT'));
  r.get('/', ah(async (_req, res) => res.json(await popularQuestionService.adminView())));
  r.put('/', ah(async (req, res) => {
    const o = { actorId: req.user.id, ip: req.ip };
    const b = req.body || {};
    if (b.mode !== undefined) await configService.update('POPULAR_QUESTIONS_MODE', String(b.mode), o);
    if (b.count !== undefined) await configService.update('POPULAR_QUESTIONS_COUNT', String(b.count), o);
    if (b.days !== undefined) await configService.update('POPULAR_QUESTIONS_DAYS', String(b.days), o);
    if (b.minSessions !== undefined) await configService.update('POPULAR_QUESTIONS_MIN_SESSIONS', String(b.minSessions), o);
    if (b.hidden !== undefined) await configService.update('POPULAR_QUESTIONS_HIDDEN', JSON.stringify(Array.isArray(b.hidden) ? b.hidden.map(String) : []), o);
    popularQuestionService.invalidate();
    res.json(await popularQuestionService.adminView());
  }));
  return r;
}

function adminSurveyRoutes({ siteContentService, surveyService }) {
  const r = express.Router();
  r.use(requirePermission('SITE_CONTENT'));
  r.get('/', ah(async (_req, res) => res.json({ survey: siteContentService.survey(), preview: await surveyService.questionnaire() })));
  r.put('/', ah(async (req, res) => res.json({ survey: await siteContentService.saveSurvey(req.body?.survey, ctx(req)) })));
  r.delete('/', ah(async (req, res) => res.json({ survey: await siteContentService.resetSurvey(ctx(req)) })));
  return r;
}

function adminConsultRoutes({ consultService, configService }) {
  const r = express.Router();
  r.use(requirePermission('CONSULT_MANAGE'));
  r.get('/', ah(async (_req, res) => res.json(await consultService.overview())));
  r.put('/config', ah(async (req, res) => {
    const o = { actorId: req.user.id, ip: req.ip };
    if (req.body?.enabled !== undefined) await configService.update('CONSULT_ENABLED', String(req.body.enabled === true), o);
    if (req.body?.autoBalance !== undefined) await configService.update('CONSULT_AUTO_BALANCE', String(req.body.autoBalance === true), o);
    res.json(await consultService.overview());
  }));
  r.put('/advisors/:id', ah(async (req, res) => res.json(await consultService.updateSettings(v.idParam(req.params), req.body, ctx(req)))));
  r.post('/rebalance', ah(async (req, res) => res.json(await consultService.rebalance({ cardId: req.body?.cardId ? v.int(req.body, 'cardId', { min: 1 }) : null }, ctx(req)))));
  r.post('/requests/:id/assign', ah(async (req, res) => res.json(await consultService.assign(v.idParam(req.params), v.int(req.body, 'cardId', { required: true, min: 1 }), ctx(req)))));
  return r;
}

function adminReportRoutes({ analyticsService, weeklyReport, healthMonitor }) {
  const r = express.Router();
  r.use(requirePermission('LEADER_REPORT'));
  r.get('/leader', ah(async (req, res) => res.json(await analyticsService.leaderReport({ from: v.date(req.query, 'from'), to: v.date(req.query, 'to') }))));
  // Báo cáo tuần: xem trước nội dung và gửi ngay qua Telegram (ngoài lịch tự gửi sáng thứ Hai).
  r.get('/weekly', ah(async (_req, res) => res.json({ ...(await weeklyReport.compose()), channels: healthMonitor.channels() })));
  r.post('/weekly/send', ah(async (_req, res) => {
    if (!healthMonitor.channels().length) throw new HttpError(409, 'Chưa cấu hình kênh Telegram/webhook (ALERT_TELEGRAM_BOT_TOKEN, ALERT_TELEGRAM_CHAT_ID)');
    const msg = await weeklyReport.compose();
    res.json({ ...msg, results: await healthMonitor.notify(msg.text) });
  }));
  return r;
}

module.exports = { adminPopularRoutes, adminNewsRoutes, adminMediaRoutes, adminSiteContentRoutes, adminSurveyRoutes, adminConsultRoutes, adminReportRoutes };
