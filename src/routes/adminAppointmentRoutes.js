'use strict';
const express = require('express');
const ExcelJS = require('exceljs');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { vnToday } = require('../utils/time');
const { AUDIENCES } = require('../constants/catalog');

const STATUS_VI = { BOOKED: 'Đã đặt', CHECKED_IN: 'Đã đến', COMPLETED: 'Đã nộp hồ sơ', CANCELLED: 'Đã hủy', NO_SHOW: 'Vắng' };
const STATUSES = Object.keys(STATUS_VI);
/** Tham số đặt lịch Phòng Tuyển sinh tự chỉnh (không cần quyền Quản trị hệ thống). */
const APPOINTMENT_SETTING_KEYS = [
  'APPOINTMENT_DAILY_LIMIT', 'APPOINTMENT_WARN_REMAINING', 'APPOINTMENT_CAPACITY_PER_SLOT', 'OFFICE_TIME_SLOTS', 'OFFICE_WORKING_DAYS',
  'APPOINTMENT_DAYS_AHEAD', 'APPOINTMENT_MIN_LEAD_HOURS', 'APPOINTMENT_REQUIRE_CONTACT', 'APPOINTMENT_REQUIRE_COMPLETE', 'OTP_REQUIRED', 'QUOTA_WARN_THRESHOLD',
];

/** "16:05 04/12/2026" theo giờ Việt Nam. */
function vnDateTime(d) {
  if (!d) return '';
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(d)).reduce((o, x) => ({ ...o, [x.type]: x.value }), {});
  return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}
const vnDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

const COLUMNS = [
  ['STT', 6], ['Mã hẹn', 15], ['Ngày hẹn', 12], ['Giờ hẹn', 13], ['Trạng thái', 14], ['Họ tên', 24], ['Số điện thoại', 14], ['SĐT đã xác thực', 10],
  ['Email', 28], ['Địa chỉ thường trú', 36], ['Điểm học tập', 10], ['Đối tượng', 26], ['Ngành đăng ký', 30], ['Giấy tờ bắt buộc còn thiếu', 36], ['Số lần đổi lịch', 9],
  ['Đặt lúc', 18], ['Check-in lúc', 18], ['Nhận hồ sơ lúc', 18], ['Hủy lúc', 18],
];
function rowOf(a, i) {
  return [
    i + 1, a.code, vnDate(a.slot_date), `${a.start_time}–${a.end_time}`, STATUS_VI[a.status] || a.status, a.contact_name || '', a.contact_phone || '',
    a.phone_verified ? 'Có' : '', a.contact_email || '', a.contact_address || '', a.academic_score === null || a.academic_score === undefined ? '' : Number(a.academic_score), AUDIENCES[a.audience] || a.audience, a.major_name || '',
    (a.checklist_snapshot?.missingMandatory || []).map((m) => m.title).join('; '), a.reschedule_count,
    vnDateTime(a.created_at), vnDateTime(a.checked_in_at), vnDateTime(a.completed_at), vnDateTime(a.cancelled_at),
  ];
}
const csvCell = (x) => {
  let s = String(x ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // chống chèn công thức khi mở bằng Excel
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

module.exports = function adminAppointmentRoutes({ appointmentService, configService }) {
  const r = express.Router();
  r.use(requirePermission('APPOINTMENT_MANAGE'));
  const o = (req) => ({ actor: req.user, ip: req.ip, note: v.str(req.body, 'note', { max: 500 }) });
  const filterOf = (q) => ({
    from: v.date(q, 'from'), to: v.date(q, 'to'), status: v.oneOf(q, 'status', STATUSES),
    q: v.str(q, 'q', { max: 100 }), majorCode: v.str(q, 'majorCode', { max: 60 }),
  });
  r.get('/calendar', ah(async (req, res) => res.json(await appointmentService.adminCalendar({ from: v.date(req.query, 'from'), to: v.date(req.query, 'to') }))));
  r.get('/day', ah(async (req, res) => res.json(await appointmentService.adminDay(v.date(req.query, 'date') || vnToday()))));
  r.get('/list', ah(async (req, res) => {
    const size = v.int(req.query, 'size', { min: 10, max: 200 }) ?? 50;
    const page = v.int(req.query, 'page', { min: 1, max: 100000 }) ?? 1;
    res.json({ page, size, ...(await appointmentService.adminList(filterOf(req.query), { limit: size, offset: (page - 1) * size })) });
  }));
  r.get('/export', ah(async (req, res) => {
    const format = v.oneOf(req.query, 'format', ['csv', 'xlsx']) || 'xlsx';
    const { filter, items, history } = await appointmentService.exportData(filterOf(req.query), { actor: req.user, ip: req.ip, format });
    const name = `lich-hen-nop-ho-so_${filter.from}_${filter.to}`;
    if (format === 'csv') {
      const lines = [COLUMNS.map(([h]) => h), ...items.map(rowOf)].map((row) => row.map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      return res.send(`﻿${lines.join('\r\n')}`); // BOM: Excel đọc đúng tiếng Việt
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'HHT Tuyển sinh';
    const ws = wb.addWorksheet('Lịch hẹn', { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells(1, 1, 1, COLUMNS.length);
    ws.getCell(1, 1).value = `DANH SÁCH LỊCH HẸN NỘP HỒ SƠ (${vnDate(filter.from)} – ${vnDate(filter.to)})`;
    ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: 'FFC8102E' } };
    ws.mergeCells(2, 1, 2, COLUMNS.length);
    ws.getCell(2, 1).value = `Xuất lúc ${vnDateTime(new Date())} bởi ${req.user.fullName || req.user.username} · ${items.length} lịch hẹn${filter.status ? ` · trạng thái: ${STATUS_VI[filter.status]}` : ''}${filter.q ? ` · tìm: ${filter.q}` : ''}`;
    ws.getCell(2, 1).font = { italic: true, color: { argb: 'FF616E7C' } };
    ws.addRow(COLUMNS.map(([h]) => h));
    const head = ws.getRow(3);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.alignment = { vertical: 'middle', wrapText: true };
    head.height = 30;
    head.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
    items.forEach((a, i) => ws.addRow(rowOf(a, i)));
    COLUMNS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + items.length, column: COLUMNS.length } };
    const hs = wb.addWorksheet('Lịch sử thay đổi', { views: [{ state: 'frozen', ySplit: 1 }] });
    hs.addRow(['Thời gian', 'Mã hẹn', 'Từ trạng thái', 'Sang trạng thái', 'Người thao tác', 'Ghi chú']);
    hs.getRow(1).font = { bold: true };
    for (const h of history) {
      const kind = h.from_status === 'BOOKED' && h.to_status === 'BOOKED' ? 'Đổi lịch' : STATUS_VI[h.to_status];
      hs.addRow([vnDateTime(h.created_at), h.code, h.from_status ? STATUS_VI[h.from_status] : '(mới đặt)', kind, h.actor_name || 'Thí sinh / hệ thống', h.note || '']);
    }
    [18, 15, 16, 16, 24, 40].forEach((w, i) => { hs.getColumn(i + 1).width = w; });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }));
  r.get('/lookup/:code', ah(async (req, res) => res.json(await appointmentService.view(req.params.code, { includeContact: true }))));
  r.post('/:code/check-in', ah(async (req, res) => res.json(await appointmentService.checkIn(req.params.code, o(req)))));
  r.post('/:code/complete', ah(async (req, res) => res.json(await appointmentService.complete(req.params.code, o(req)))));
  r.post('/:code/cancel', ah(async (req, res) => res.json(await appointmentService.cancel(req.params.code, o(req)))));
  r.put('/slots/:id', ah(async (req, res) => res.json(await appointmentService.updateSlot(v.idParam(req.params), {
    capacity: v.int(req.body, 'capacity', { label: 'Sức chứa', min: 0, max: 1000 }) ?? undefined,
    isClosed: v.bool(req.body, 'isClosed') ?? undefined,
    actor: req.user, ip: req.ip,
  }))));
  r.post('/holidays', ah(async (req, res) => res.json(await appointmentService.setHoliday({
    day: v.date(req.body, 'day', { label: 'Ngày', required: true }),
    reason: v.str(req.body, 'reason', { label: 'Lý do', max: 200 }) || 'Nghỉ',
    remove: v.bool(req.body, 'remove', { fallback: false }),
    actor: req.user, ip: req.ip,
  }))));
  r.put('/day-limits/:day', requirePermission('APPOINTMENT_CONFIG'), ah(async (req, res) => {
    const day = v.date(req.params, 'day', { label: 'Ngày', required: true });
    const raw = req.body?.max;
    const max = raw === null || raw === '' || raw === undefined ? null : v.int(req.body, 'max', { label: 'Giới hạn hồ sơ', min: 0, max: 100000 });
    res.json(await appointmentService.setDayLimit({ day, max, actor: req.user, ip: req.ip }));
  }));
  // Cài đặt đặt lịch cho Phòng Tuyển sinh (giới hạn hồ sơ/ngày, báo vàng, khung giờ, OTP…).
  r.get('/settings', requirePermission('APPOINTMENT_CONFIG'), (_req, res) => res.json({ configs: configService.list().filter((c) => APPOINTMENT_SETTING_KEYS.includes(c.key)) }));
  r.put('/settings/:key', requirePermission('APPOINTMENT_CONFIG'), ah(async (req, res) => {
    const key = v.oneOf(req.params, 'key', APPOINTMENT_SETTING_KEYS, { required: true, label: 'Tham số' });
    const row = await configService.update(key, v.str(req.body, 'value', { label: 'Giá trị', max: 2000 }) ?? '', { actorId: req.user.id, ip: req.ip });
    res.json({ config: { key: row.key, value: row.value } });
  }));
  r.post('/generate-slots', ah(async (_req, res) => res.json(await appointmentService.generateSlots())));
  return r;
};

module.exports.vnDateTime = vnDateTime;
module.exports.APPOINTMENT_SETTING_KEYS = APPOINTMENT_SETTING_KEYS;
