'use strict';
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const auditRepository = require('../repositories/auditRepository');
const jobRepository = require('../repositories/jobRepository');

module.exports = function adminConfigRoutes({ db, configService, llm, healthMonitor, zalo }) {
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

  // ----- Gửi mã OTP qua Zalo (ZNS/ZBS) -----
  r.get('/zalo', ah(async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ...(await zalo.status()), otpMode: configService.getOr('OTP_MODE', 'DEMO') });
  }));
  /**
   * Cấu hình API Zalo OA ngay trên trang quản trị (không cần sửa biến môi trường trên Render):
   * App ID, App Secret (mã hóa, không bao giờ trả về), mã mẫu tin OTP, tên tham số mã, chế độ thử, bật gửi OTP qua Zalo.
   */
  r.put('/zalo/app', ah(async (req, res) => {
    const o = { actorId: req.user.id, ip: req.ip };
    const b = req.body || {};
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    const changed = [];
    if (has('appId')) {
      const id = v.str(b, 'appId', { label: 'App ID', max: 40 }) || '';
      if (id && !/^\d{5,30}$/.test(id)) return res.status(400).json({ error: 'App ID của Zalo chỉ gồm chữ số' });
      await configService.update('ZALO_APP_ID', id, o); changed.push('appId');
    }
    if (has('appSecret') && String(b.appSecret || '').trim()) {
      const secret = v.str(b, 'appSecret', { label: 'App Secret', max: 200 });
      await zalo.setAppSecret(secret); changed.push('appSecret');
    }
    if (b.clearAppSecret === true) { await zalo.setAppSecret(''); changed.push('appSecret-cleared'); }
    if (has('templateId')) {
      const t = v.str(b, 'templateId', { label: 'Mã mẫu tin', max: 40 }) || '';
      if (t && !/^\d{1,30}$/.test(t)) return res.status(400).json({ error: 'Mã mẫu tin (template_id) chỉ gồm chữ số' });
      await configService.update('ZALO_ZNS_TEMPLATE_ID', t, o); changed.push('templateId');
    }
    if (has('otpParam')) {
      const p = v.str(b, 'otpParam', { label: 'Tên tham số mã OTP', max: 40 }) || 'otp';
      if (!/^[A-Za-z0-9_]{1,40}$/.test(p)) return res.status(400).json({ error: 'Tên tham số chỉ gồm chữ không dấu, số, gạch dưới' });
      await configService.update('ZALO_ZNS_OTP_PARAM', p, o); changed.push('otpParam');
    }
    if (has('extraData')) { await configService.update('ZALO_ZNS_EXTRA_DATA', String(b.extraData || '').trim(), o); changed.push('extraData'); }
    if (has('devMode')) { await configService.update('ZALO_ZNS_DEV_MODE', String(b.devMode === true), o); changed.push('devMode'); }
    if (has('otpMode')) {
      const mode = v.oneOf(b, 'otpMode', ['DEMO', 'SMS', 'ZALO', 'ZALO_SMS'], { label: 'Cách gửi OTP' });
      await configService.update('OTP_MODE', mode, o); changed.push('otpMode');
    }
    await auditRepository.insert(db, { actorId: req.user.id, action: 'ZALO_APP_SET', targetType: 'SYSTEM', targetId: 'zalo', ip: req.ip, payload: { changed } });
    res.set('Cache-Control', 'no-store');
    res.json({ ...(await zalo.status()), otpMode: configService.getOr('OTP_MODE', 'DEMO') });
  }));
  r.put('/zalo/refresh-token', ah(async (req, res) => {
    const token = v.str(req.body, 'refreshToken', { required: true, label: 'Mã làm mới', max: 2000 });
    try {
      const st = await zalo.setRefreshToken(token);
      await auditRepository.insert(db, { actorId: req.user.id, action: 'ZALO_TOKEN_SET', targetType: 'SYSTEM', targetId: 'zalo', ip: req.ip });
      res.json(st);
    } catch (err) {
      res.status(400).json({ error: `${err.message}. Lấy mã làm mới mới (refresh token) rồi thử lại – mỗi mã chỉ dùng được 1 lần.` });
    }
  }));
  r.post('/zalo/test', ah(async (req, res) => {
    const phone = v.phone(req.body, 'phone', { required: true });
    const code = String(require('node:crypto').randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      const out = await zalo.sendOtp(phone, code, { minutes: configService.getOr('OTP_TTL_MINUTES', 5) });
      await auditRepository.insert(db, { actorId: req.user.id, action: 'ZALO_TEST', targetType: 'SYSTEM', targetId: 'zalo', ip: req.ip, payload: { ok: true } });
      res.json({ ok: true, code, msgId: out.msgId, quota: out.quota });
    } catch (err) {
      await auditRepository.insert(db, { actorId: req.user.id, action: 'ZALO_TEST', targetType: 'SYSTEM', targetId: 'zalo', ip: req.ip, payload: { ok: false, error: err.message.slice(0, 200) } });
      res.status(400).json({ error: err.message });
    }
  }));
  return r;
};
