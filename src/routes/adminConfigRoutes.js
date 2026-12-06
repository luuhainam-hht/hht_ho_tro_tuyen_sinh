'use strict';
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const auditRepository = require('../repositories/auditRepository');
const jobRepository = require('../repositories/jobRepository');

module.exports = function adminConfigRoutes({ db, configService, llm, healthMonitor }) {
  const r = express.Router();
  r.use(requirePermission('CONFIG'));
  r.get('/configs', (_req, res) => res.json({ configs: configService.list(), llmKeys: llm.keyStatus() }));
  r.put('/configs/:key', ah(async (req, res) => {
    const key = v.str(req.params, 'key', { required: true, max: 64, pattern: /^[A-Z][A-Z0-9_]*$/ });
    const row = await configService.update(key, (v.str(req.body, 'value', { label: 'Giá trị', max: 2000 }) ?? ''), {
      actorId: req.user.id, ip: req.ip, reason: v.str(req.body, 'reason', { max: 500 }),
    });
    // Đổi model embedding -> vector cũ không còn so sánh được -> tạo lại toàn bộ.
    if (key === 'EMBEDDING_MODEL' || key === 'EMBEDDING_DIM') await jobRepository.enqueue(db, { type: 'REEMBED_ALL', payload: { reset: true } });
    res.json({ config: { key: row.key, value: row.value } });
  }));
  r.get('/audit', ah(async (req, res) => res.json({ items: await auditRepository.list(db, { limit: v.int(req.query, 'limit', { min: 1, max: 500 }) ?? 100 }) })));
  r.get('/jobs', ah(async (_req, res) => res.json({ items: await jobRepository.listRecent(db) })));
  // Tình trạng hệ thống (cùng dữ liệu với /api/health/deep, kèm kênh cảnh báo) và gửi tin thử cảnh báo.
  r.get('/health', ah(async (_req, res) => {
    if (!healthMonitor) return res.json({ status: 'unknown', problems: [], checks: {}, channels: [] });
    const h = await healthMonitor.check();
    res.set('Cache-Control', 'no-store');
    return res.json({ ...h, channels: healthMonitor.channels() });
  }));
  r.post('/health/test-alert', ah(async (req, res) => {
    if (!healthMonitor || !healthMonitor.channels().length) {
      return res.status(400).json({ error: 'Chưa cấu hình kênh cảnh báo (ALERT_TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID hoặc ALERT_WEBHOOK_URL trong .env / biến môi trường).' });
    }
    const results = await healthMonitor.sendTest();
    await auditRepository.insert(db, { actorId: req.user.id, action: 'ALERT_TEST', targetType: 'SYSTEM', ip: req.ip, payload: { results: results.map((x) => ({ channel: x.channel, ok: x.ok })) } });
    return res.json({ results });
  }));
  return r;
};
