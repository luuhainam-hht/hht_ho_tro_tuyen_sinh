'use strict';
/**
 * Sự kiện tuyển sinh (Ngày hội tư vấn, tham quan Trường):
 *   GET  /api/events                  danh sách sự kiện đang/ sắp diễn ra (công khai)
 *   POST /api/events/:id/register     thí sinh đăng ký tham dự (OTP như đặt lịch), nhận vé QR
 *   GET  /api/events/ticket/:code     mở lại vé (mã SK-XXXX-XXXX)
 *   /api/admin/events                 Phòng Tuyển sinh: thêm/sửa/hủy, danh sách người đăng ký, điểm danh, xuất CSV
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');

const csvCell = (x) => {
  let s = String(x ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function publicEventRoutes({ eventService, limits }) {
  const r = express.Router();
  r.get('/', ah(async (_req, res) => res.json({ items: await eventService.publicList() })));
  r.get('/ticket/:code', limits.codeLookup, ah(async (req, res) => res.set('Cache-Control', 'no-store').json({ ticket: await eventService.ticket(req.params.code) })));
  r.post('/:id/register', limits.eventRegister, ah(async (req, res) => res.status(201).json(await eventService.register(v.idParam(req.params), {
    fullName: v.str(req.body, 'fullName', { label: 'Họ và tên', max: 100 }),
    phone: v.phone(req.body, 'phone'),
    email: v.email(req.body, 'email'),
    guests: v.int(req.body, 'guests', { label: 'Số người', min: 1, max: 5 }) ?? 1,
    consent: v.bool(req.body, 'consent', { fallback: false }),
    otpToken: v.str(req.body, 'otpToken', { max: 100 }),
    ip: req.ip,
  }))));
  return r;
}

function adminEventRoutes({ eventService }) {
  const r = express.Router();
  r.use(requirePermission('EVENT_MANAGE'));
  const ctx = (req) => ({ actor: req.user, ip: req.ip });
  const body = (req) => ({
    title: v.str(req.body, 'title', { label: 'Tên sự kiện', required: true, max: 200 }),
    kind: v.str(req.body, 'kind', { max: 20 }),
    description: v.str(req.body, 'description', { label: 'Mô tả', max: 4000 }),
    location: v.str(req.body, 'location', { label: 'Địa điểm', max: 300 }),
    startsAt: v.str(req.body, 'startsAt', { label: 'Bắt đầu', required: true, max: 40 }),
    endsAt: v.str(req.body, 'endsAt', { label: 'Kết thúc', max: 40 }),
    capacity: v.int(req.body, 'capacity', { label: 'Số chỗ', min: 1, max: 100000 }),
    status: v.str(req.body, 'status', { max: 20 }),
  });
  r.get('/', ah(async (_req, res) => res.json({ items: await eventService.adminList(), kinds: eventService.KINDS, statuses: eventService.STATUSES })));
  r.post('/check-in', ah(async (req, res) => res.json(await eventService.checkIn(v.str(req.body, 'code', { label: 'Mã vé', required: true, max: 200 }), {
    eventId: v.int(req.body, 'eventId', { min: 1 }), ...ctx(req),
  }))));
  r.get('/remind-due', ah(async (_req, res) => res.json(await eventService.remindDue())));
  r.put('/registrations/:id/reminded', ah(async (req, res) => res.json(await eventService.markReminded(v.idParam(req.params), ctx(req)))));
  r.post('/', ah(async (req, res) => res.status(201).json(await eventService.save(null, body(req), ctx(req)))));
  r.put('/:id', ah(async (req, res) => res.json(await eventService.save(v.idParam(req.params), body(req), ctx(req)))));
  r.delete('/:id', ah(async (req, res) => res.json(await eventService.remove(v.idParam(req.params), ctx(req)))));
  r.get('/:id/registrations', ah(async (req, res) => res.json({ items: await eventService.registrations(v.idParam(req.params)) })));
  r.get('/:id/registrations.csv', ah(async (req, res) => {
    const rows = await eventService.registrations(v.idParam(req.params));
    const head = ['STT', 'Họ tên', 'Số điện thoại', 'Email', 'Số người', 'Trạng thái', 'Nguồn', 'Đăng ký lúc'];
    const st = { REGISTERED: 'Đã đăng ký', ATTENDED: 'Đã tham dự', CANCELLED: 'Đã hủy' };
    const lines = [head, ...rows.map((x, i) => [i + 1, x.full_name, x.phone, x.email, x.guests, st[x.status], x.source,
      new Date(x.created_at).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })])].map((l) => l.map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="su-kien-${req.params.id}-dang-ky.csv"`);
    res.send(`﻿${lines.join('\r\n')}`);
  }));
  r.put('/registrations/:id', ah(async (req, res) => res.json(await eventService.setAttendance(v.idParam(req.params), v.str(req.body, 'status', { required: true, max: 20 }), ctx(req)))));
  return r;
}

module.exports = { publicEventRoutes, adminEventRoutes };
