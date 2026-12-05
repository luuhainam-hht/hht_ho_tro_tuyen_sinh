'use strict';
/**
 * /api/admin/contact-cards – thẻ cán bộ tư vấn trên trang Liên hệ.
 *   /me…        cán bộ tự sửa thẻ của mình (CONTACT_CARD_SELF, thẻ phải được gắn với tài khoản)
 *   /, /:id…    Phòng Tuyển sinh / Quản trị quản lý mọi thẻ (CONTACT_CARD_MANAGE)
 * Ảnh gửi dạng data URL (đã thu nhỏ ở trình duyệt); server.js cho riêng đường /photo body tới 900 KB.
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const { requirePermission, hasPermission } = require('../middleware/auth');

/** Trường có trong body mới đổi; chuỗi rỗng = xóa (trừ họ tên). */
function cardFields(body, { manage }) {
  const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
  const f = {};
  if (has('fullName')) f.fullName = v.str(body, 'fullName', { label: 'Họ tên hiển thị', max: 80, min: 2 });
  if (has('position')) f.position = v.str(body, 'position', { label: 'Chức danh', max: 120 }) || 'Cán bộ tư vấn tuyển sinh';
  if (has('phone')) f.phone = v.phone(body, 'phone');
  if (has('zaloPhone')) f.zaloPhone = v.phone(body, 'zaloPhone', { label: 'Số Zalo' });
  if (has('email')) f.email = v.email(body, 'email');
  if (has('intro')) f.intro = v.str(body, 'intro', { label: 'Giới thiệu ngắn', max: 300 }) || '';
  if (manage) {
    if (has('isVisible')) f.isVisible = v.bool(body, 'isVisible', { fallback: true });
    if (has('orderNo')) f.orderNo = v.int(body, 'orderNo', { label: 'Thứ tự', min: 0, max: 10000 });
    if (has('staffId')) f.staffId = body.staffId === null || body.staffId === '' ? null : v.int(body, 'staffId', { label: 'Tài khoản cán bộ', min: 1 });
  }
  return f;
}

function sendPhoto(res, p, { cache }) {
  res.set('Content-Type', p.mime);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', cache);
  res.send(p.data);
}

module.exports = function adminContactCardRoutes({ contactCardService }) {
  const r = express.Router();
  const ctx = (req, extra = {}) => ({ actor: req.user, ip: req.ip, ...extra });
  const manage = requirePermission('CONTACT_CARD_MANAGE');
  const self = requirePermission('CONTACT_CARD_SELF');

  // --- Thẻ của tôi ---
  r.get('/me', self, ah(async (req, res) => res.json({ card: await contactCardService.findByStaff(req.user.id) })));
  r.put('/me', self, ah(async (req, res) => {
    const id = await contactCardService.cardIdOfStaff(req.user.id);
    res.json({ card: await contactCardService.update(id, cardFields(req.body, { manage: false }), ctx(req, { self: true })) });
  }));
  r.put('/me/photo', self, ah(async (req, res) => {
    const id = await contactCardService.cardIdOfStaff(req.user.id);
    res.json({ card: await contactCardService.setPhoto(id, req.body?.image, ctx(req, { self: true })) });
  }));
  r.delete('/me/photo', self, ah(async (req, res) => {
    const id = await contactCardService.cardIdOfStaff(req.user.id);
    res.json({ card: await contactCardService.removePhoto(id, ctx(req, { self: true })) });
  }));

  // --- Phòng Tuyển sinh / Quản trị ---
  r.get('/', manage, ah(async (_req, res) => res.json(await contactCardService.listAll())));
  r.post('/', manage, ah(async (req, res) => res.status(201).json({ card: await contactCardService.create(cardFields(req.body, { manage: true }), ctx(req)) })));
  r.put('/order', manage, ah(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : null;
    if (!ids || !ids.length || ids.length > 500 || ids.some((x) => !Number.isInteger(x) || x < 1)) throw new HttpError(400, 'Danh sách thứ tự không hợp lệ');
    await contactCardService.reorder(ids, ctx(req));
    res.json({ ok: true });
  }));
  r.put('/:id', manage, ah(async (req, res) => res.json({ card: await contactCardService.update(v.idParam(req.params), cardFields(req.body, { manage: true }), ctx(req)) })));
  r.delete('/:id', manage, ah(async (req, res) => { await contactCardService.remove(v.idParam(req.params), ctx(req)); res.json({ ok: true }); }));
  r.put('/:id/photo', manage, ah(async (req, res) => res.json({ card: await contactCardService.setPhoto(v.idParam(req.params), req.body?.image, ctx(req)) })));
  r.delete('/:id/photo', manage, ah(async (req, res) => res.json({ card: await contactCardService.removePhoto(v.idParam(req.params), ctx(req)) })));

  // Xem ảnh cả khi thẻ đang ẩn: người quản lý, hoặc chính chủ thẻ.
  r.get('/:id/photo', self, ah(async (req, res) => {
    const id = v.idParam(req.params);
    if (!hasPermission(req.user, 'CONTACT_CARD_MANAGE')) {
      const mine = await contactCardService.findByStaff(req.user.id);
      if (!mine || mine.id !== id) throw new HttpError(403, 'Bạn chỉ xem được ảnh thẻ của mình');
    }
    sendPhoto(res, await contactCardService.photo(id, { publicOnly: false }), { cache: 'private, no-store' });
  }));
  return r;
};

module.exports.sendPhoto = sendPhoto;
