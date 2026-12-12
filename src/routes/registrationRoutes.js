'use strict';
/** Đăng ký xét tuyển trực tuyến: trang công khai gửi, cán bộ xem/cập nhật/xuất Excel. Không nhận ảnh hay giấy tờ. */
const express = require('express');
const ExcelJS = require('exceljs');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { HttpError } = require('../utils/httpError');
const { STATUSES } = require('../services/registrationService');
const { vnDateTime } = require('./adminAppointmentRoutes');

const STATUS_KEYS = Object.keys(STATUSES);
const SOURCE_LABEL = { direct: 'Vào thẳng', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
const csvCell = (x) => {
  let s = String(x ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const wishText = (w) => `${w.majorName}${w.levelName ? ` (${w.levelName})` : ''}`;

function readWishes(body) {
  const raw = body?.wishes;
  if (!Array.isArray(raw)) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 nguyện vọng');
  if (raw.length > 3) throw new HttpError(400, 'Chọn tối đa 3 nguyện vọng');
  return raw.map((w) => ({
    majorCode: v.str(w || {}, 'majorCode', { label: 'Ngành', max: 60 }),
    level: v.str(w || {}, 'level', { label: 'Hệ', max: 30, pattern: /^[A-Z][A-Z0-9_]{1,29}$/ }),
  }));
}

function publicRegistrationRoutes({ registrationService, visitorHash, limits }) {
  const r = express.Router();
  r.post('/', limits.register, ah(async (req, res) => {
    res.status(201).json(await registrationService.submit({
      fullName: v.str(req.body, 'fullName', { label: 'Họ và tên', max: 100 }),
      phone: v.phone(req.body, 'phone'),
      email: v.email(req.body, 'email'),
      address: v.str(req.body, 'address', { label: 'Địa chỉ', max: 300 }),
      academicScore: v.number(req.body, 'academicScore', { label: 'Điểm học tập (thang 10)', min: 0, max: 10 }),
      wishes: readWishes(req.body),
      consent: v.bool(req.body, 'consent', { fallback: false }),
      otpToken: v.str(req.body, 'otpToken', { max: 100 }),
      visitorHash: visitorHash(req), ip: req.ip,
    }));
  }));
  // Thí sinh tự tra cứu trạng thái: mã đăng ký + SĐT (giới hạn như tra cứu mã hẹn).
  r.post('/lookup', limits.codeLookup, ah(async (req, res) => res.json(await registrationService.lookup(
    v.str(req.body, 'code', { label: 'Mã đăng ký', required: true, max: 20 }), v.phone(req.body, 'phone', { required: true }),
  ))));
  return r;
}

const COLUMNS = [['STT', 6], ['Mã đăng ký', 16], ['Gửi lúc', 18], ['Trạng thái', 14], ['Họ tên', 24], ['Số điện thoại', 14], ['SĐT đã xác thực', 10],
  ['Email', 28], ['Địa chỉ', 36], ['Điểm học tập', 10], ['Nguyện vọng 1', 32], ['Nguyện vọng 2', 32], ['Nguyện vọng 3', 32], ['Cán bộ xử lý', 22], ['Ghi chú', 40], ['Nguồn', 14], ['Trang vào đầu tiên', 26]];
const rowOf = (x, i) => [i + 1, x.code, vnDateTime(x.created_at), STATUSES[x.status] || x.status, x.full_name, x.phone, x.phone_verified ? 'Có' : '',
  x.email || '', x.address || '', x.academic_score === null || x.academic_score === undefined ? '' : Number(x.academic_score), ...[0, 1, 2].map((k) => (x.wishes[k] ? wishText(x.wishes[k]) : '')), x.handled_by_name || '', x.staff_note || '', SOURCE_LABEL[x.source] || x.source || '', x.landing_page || ''];

function adminRegistrationRoutes({ registrationService }) {
  const r = express.Router();
  r.use(requirePermission('REGISTRATION_MANAGE'));
  const filterOf = (q) => ({
    status: v.oneOf(q, 'status', STATUS_KEYS), q: v.str(q, 'q', { max: 100 }), majorCode: v.str(q, 'majorCode', { max: 60 }),
    from: v.date(q, 'from'), to: v.date(q, 'to'),
  });
  r.get('/', ah(async (req, res) => {
    const size = v.int(req.query, 'size', { min: 10, max: 200 }) ?? 50;
    const page = v.int(req.query, 'page', { min: 1, max: 100000 }) ?? 1;
    res.json({ page, size, statuses: STATUSES, ...(await registrationService.adminList(filterOf(req.query), { limit: size, offset: (page - 1) * size })) });
  }));
  r.get('/export', ah(async (req, res) => {
    const format = v.oneOf(req.query, 'format', ['csv', 'xlsx']) || 'xlsx';
    const filter = filterOf(req.query);
    const items = await registrationService.exportData(filter, { actor: req.user, ip: req.ip });
    const name = `dang-ky-xet-tuyen_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'csv') {
      const lines = [COLUMNS.map(([h]) => h), ...items.map(rowOf)].map((row) => row.map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      return res.send(`﻿${lines.join('\r\n')}`);
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'HHT Tuyển sinh';
    const ws = wb.addWorksheet('Đăng ký xét tuyển', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells(1, 1, 1, COLUMNS.length);
    ws.getCell(1, 1).value = 'DANH SÁCH ĐĂNG KÝ XÉT TUYỂN TRỰC TUYẾN';
    ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FFC8102E' } };
    ws.mergeCells(2, 1, 2, COLUMNS.length);
    ws.getCell(2, 1).value = `Xuất lúc ${vnDateTime(new Date())} bởi ${req.user.fullName || req.user.username} · ${items.length} đăng ký${filter.status ? ` · ${STATUSES[filter.status]}` : ''}${filter.q ? ` · tìm: ${filter.q}` : ''}`;
    ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF616E7C' } };
    ws.addRow(COLUMNS.map(([h]) => h));
    const head = ws.getRow(3);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.alignment = { vertical: 'middle', wrapText: true };
    head.height = 30;
    head.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
    items.forEach((x, i) => ws.addRow(rowOf(x, i)));
    COLUMNS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + items.length, column: COLUMNS.length } };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }));
  r.get('/:id/history', ah(async (req, res) => res.json({ items: await registrationService.history(v.idParam(req.params)) })));
  r.put('/:id', ah(async (req, res) => {
    const has = (k) => Object.prototype.hasOwnProperty.call(req.body || {}, k);
    res.json(await registrationService.update(v.idParam(req.params), {
      status: has('status') ? v.oneOf(req.body, 'status', STATUS_KEYS, { required: true, label: 'Trạng thái' }) : undefined,
      note: has('note') ? (v.str(req.body, 'note', { label: 'Ghi chú', max: 1000 }) || '') : undefined,
      actor: req.user, ip: req.ip,
    }));
  }));
  return r;
}

module.exports = { publicRegistrationRoutes, adminRegistrationRoutes };
