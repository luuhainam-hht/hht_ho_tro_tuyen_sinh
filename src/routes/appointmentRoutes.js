'use strict';
/** M6 – Đặt lịch hẹn nộp hồ sơ (thí sinh). Mã hẹn là "chìa khóa": không trả SĐT/email qua kênh công khai. */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { AUDIENCES } = require('../constants/catalog');

// Mã giấy tờ: chữ in hoa không dấu, số, gạch dưới (mã do Phòng Tuyển sinh đặt có thể có số, vd HS01).
const DOC_CODE = /^[A-Z0-9_]{2,40}$/;

module.exports = function appointmentRoutes({ appointmentService, otpService, visitorHash, limits }) {
  const r = express.Router();

  r.get('/slots', ah(async (req, res) => res.json(await appointmentService.availableSlots({ from: v.date(req.query, 'from'), to: v.date(req.query, 'to') }))));

  r.post('/checklist/evaluate', ah(async (req, res) => {
    const out = await appointmentService.evaluateChecklist({
      audience: v.oneOf(req.body, 'audience', Object.keys(AUDIENCES), { required: true, label: 'Đối tượng' }),
      majorCode: v.str(req.body, 'majorCode', { max: 60 }),
      confirmedDocCodes: v.strArray(req.body, 'confirmedDocCodes', { pattern: DOC_CODE }),
    });
    res.json(out);
  }));

  r.post('/', limits.booking, ah(async (req, res) => {
    res.status(201).json(await appointmentService.book({
      audience: v.oneOf(req.body, 'audience', Object.keys(AUDIENCES), { required: true, label: 'Đối tượng' }),
      majorCode: v.str(req.body, 'majorCode', { max: 60 }),
      slotId: v.int(req.body, 'slotId', { label: 'Khung giờ', required: true, min: 1 }),
      confirmedDocCodes: v.strArray(req.body, 'confirmedDocCodes', { pattern: DOC_CODE }),
      contactName: v.str(req.body, 'contactName', { label: 'Họ tên', max: 100 }),
      contactPhone: v.phone(req.body, 'contactPhone'),
      contactEmail: v.email(req.body, 'contactEmail'),
      contactAddress: v.str(req.body, 'contactAddress', { label: 'Địa chỉ thường trú', max: 300 }),
      academicScore: v.number(req.body, 'academicScore', { label: 'Điểm học tập (thang 10)', min: 0, max: 10 }),
      consent: v.bool(req.body, 'consent', { fallback: false }),
      otpToken: v.str(req.body, 'otpToken', { max: 100 }),
      visitorHash: visitorHash(req),
    }));
  }));

  // Xác thực SĐT bằng OTP (đặt TRƯỚC '/:code').
  r.post('/otp/send', limits.otp, ah(async (req, res) => res.json(await otpService.send(v.phone(req.body, 'phone', { required: true }), { ip: req.ip, channel: v.oneOf(req.body, 'channel', ['ZALO', 'SMS']) || null }))));
  r.post('/otp/verify', limits.otp, ah(async (req, res) => res.json(await otpService.verify(
    v.phone(req.body, 'phone', { required: true }), v.str(req.body, 'code', { label: 'Mã xác thực', required: true, max: 6 }),
  ))));

  // Quên mã hẹn (đặt TRƯỚC '/:code'): SĐT + ngày hẹn phải khớp; giới hạn tần suất riêng.
  r.post('/recover', limits.codeRecover, ah(async (req, res) => res.json(await appointmentService.recover({
    phone: v.phone(req.body, 'phone', { required: true }),
    date: v.date(req.body, 'date', { label: 'Ngày hẹn', required: true }),
  }))));

  r.get('/:code', limits.codeLookup, ah(async (req, res) => res.json(await appointmentService.view(req.params.code))));
  r.post('/:code/cancel', limits.codeLookup, ah(async (req, res) => res.json(await appointmentService.cancel(req.params.code))));
  r.post('/:code/erase', limits.codeRecover, ah(async (req, res) => res.json(await appointmentService.erasePersonalData(req.params.code, {
    phoneLast4: v.str(req.body, 'phoneLast4', { max: 4, pattern: /^\d{4}$/ }) || '', ip: req.ip,
  }))));
  r.post('/:code/reschedule', limits.codeLookup, ah(async (req, res) => {
    res.json(await appointmentService.reschedule(req.params.code, v.int(req.body, 'slotId', { label: 'Khung giờ', required: true, min: 1 })));
  }));
  r.get('/:code/ics', limits.codeLookup, ah(async (req, res) => {
    const a = await appointmentService.view(req.params.code);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="lich-hen-${a.code}.ics"`);
    res.send(appointmentService.ics(a));
  }));
  return r;
};
