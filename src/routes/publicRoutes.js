'use strict';
/** Mount trần tại '/api' -> đăng ký SAU CÙNG để không chặn route cụ thể. Không yêu cầu đăng nhập. */
const express = require('express');
const ah = require('../utils/asyncHandler');

module.exports = function publicRoutes({ db, handbookService, llm, pgBusState, wsHub, healthMonitor }) {
  const r = express.Router();
  r.get('/health', (_req, res) => res.json({ status: 'ok' }));
  // Trang giám sát ngoài (UptimeRobot, scripts/uptime-check.js) gọi đường này. 503 = sự cố thật (CSDL hỏng);
  // "warn" (AI lỗi nhiều, việc nền lỗi) vẫn trả 200 để Docker không khởi động lại máy chủ vì lỗi phía AI.
  r.get('/health/deep', ah(async (_req, res) => {
    const started = Date.now();
    if (!healthMonitor) {
      await db.query('SELECT 1');
      return res.json({ status: 'ok', dbLatencyMs: Date.now() - started, realtimeBus: pgBusState(), wsClients: wsHub.clientCount(), llm: { configured: llm.available() } });
    }
    const h = await healthMonitor.check();
    res.set('Cache-Control', 'no-store');
    return res.status(h.status === 'down' ? 503 : 200).json({
      status: h.status, problems: h.problems, dbLatencyMs: h.checks.db.latencyMs ?? null, realtimeBus: pgBusState(), wsClients: wsHub.clientCount(),
      llm: { configured: llm.available(), calls15m: h.checks.ai.calls ?? 0, errors15m: h.checks.ai.errors ?? 0 },
      jobs: { failed24h: h.checks.jobs.failed24h ?? 0, stuck: h.checks.jobs.stuck ?? 0 },
      alertChannels: healthMonitor.channels(), uptimeSeconds: h.uptimeSeconds, checkedAt: h.checkedAt,
    });
  }));
  r.get('/meta', (_req, res) => res.json(handbookService.meta()));
  return r;
};
