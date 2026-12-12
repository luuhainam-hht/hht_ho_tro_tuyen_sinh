'use strict';
/**
 * Mã QR theo kênh:
 *   GET /q/:code                    quét/bấm -> đếm lượt -> chuyển tới trang đích kèm nguồn (công khai)
 *   /api/admin/qr-links             Phòng Tuyển sinh: thêm/sửa/tắt/xóa, số lượt quét, số thí sinh mỗi kênh mang lại
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');

function qrRedirectRoute({ trackingLinkService }) {
  return ah(async (req, res) => {
    const to = await trackingLinkService.hit(req.params.code, { userAgent: req.get('user-agent') || '' });
    res.set('Cache-Control', 'no-store').set('X-Robots-Tag', 'noindex').redirect(302, to);
  });
}

function adminQrLinkRoutes({ trackingLinkService }) {
  const r = express.Router();
  r.use(requirePermission('EVENT_MANAGE'));
  const ctx = (req) => ({ actor: req.user, ip: req.ip });
  const body = (req) => ({
    name: v.str(req.body, 'name', { label: 'Tên kênh', required: true, max: 120 }),
    code: v.str(req.body, 'code', { label: 'Mã đường dẫn', max: 40 }),
    channel: v.str(req.body, 'channel', { max: 20 }),
    targetPath: v.str(req.body, 'targetPath', { label: 'Trang đích', max: 200 }),
    note: v.str(req.body, 'note', { label: 'Ghi chú', max: 500 }),
    isActive: v.bool(req.body, 'isActive', { fallback: true }),
  });
  r.get('/', ah(async (_req, res) => res.json({ items: await trackingLinkService.list(), channels: trackingLinkService.CHANNELS })));
  r.get('/:id/daily', ah(async (req, res) => res.json({ items: await trackingLinkService.daily(v.idParam(req.params)) })));
  r.post('/', ah(async (req, res) => res.status(201).json(await trackingLinkService.save(null, body(req), ctx(req)))));
  r.put('/:id', ah(async (req, res) => res.json(await trackingLinkService.save(v.idParam(req.params), body(req), ctx(req)))));
  r.delete('/:id', ah(async (req, res) => res.json(await trackingLinkService.remove(v.idParam(req.params), ctx(req)))));
  return r;
}

module.exports = { qrRedirectRoute, adminQrLinkRoutes };
