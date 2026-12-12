'use strict';
/**
 * Thí sinh tiềm năng (mount /api/admin/prospects):
 *   GET  /                 danh sách gom theo SĐT (lọc giai đoạn, tiềm năng, nguồn, tìm kiếm)
 *   GET  /export?format=   Excel/CSV
 *   GET  /:phone/timeline  mọi lần đăng ký/đặt lịch/hỏi/sự kiện của một số
 *   PUT  /:phone           đổi giai đoạn, ghi chú, cán bộ phụ trách
 *   POST /campaign         gửi Zalo hàng loạt (mẫu ZNS đã duyệt, chỉ người đã đồng ý)
 */
const express = require('express');
const ExcelJS = require('exceljs');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { STAGES } = require('../services/prospectService');
const { ROLE_LABEL_VI } = require('../constants/roles');

const SOURCE = { direct: 'Vào thẳng', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
const vnDateTime = (d) => (d ? new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }) : '');
const csvCell = (x) => {
  let s = String(x ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const COLUMNS = [['STT', 6], ['Họ tên', 24], ['Số điện thoại', 14], ['Email', 26], ['Điểm học tập', 10], ['Ngành quan tâm', 30], ['Giai đoạn', 20],
  ['Đã làm', 40], ['Số lần liên hệ', 10], ['Nguồn', 14], ['Đồng ý nhận liên hệ', 10], ['Cán bộ phụ trách', 22], ['Ghi chú', 40], ['Lần đầu', 18], ['Gần nhất', 18]];
const rowOf = (x, i) => [i + 1, x.name || '', x.phone, x.email || '', x.score ?? '', x.major || '', STAGES[x.stage] || x.stage, x.kindsLabel.join('; '),
  x.touches, SOURCE[x.source] || x.source || 'Vào thẳng', x.consent ? 'Có' : 'Không', x.assigned_name || '', x.note || '', vnDateTime(x.first_at), vnDateTime(x.last_at)];

module.exports = function prospectRoutes({ prospectService, db }) {
  const r = express.Router();
  r.use(requirePermission('PROSPECT_MANAGE'));
  // Cán bộ có thể nhận phụ trách thí sinh: Phòng Tuyển sinh + cán bộ tư vấn đang hoạt động.
  r.get('/staff', ah(async (_req, res) => {
    const { rows } = await db.query(`SELECT id, full_name, role FROM staff WHERE is_active AND role IN ('ADMISSION_OFFICE', 'ADVISOR') ORDER BY role, full_name`);
    res.json({ items: rows.map((x) => ({ ...x, role_label: ROLE_LABEL_VI[x.role] })) });
  }));
  const filterOf = (q, req) => ({
    stage: v.oneOf(q, 'stage', Object.keys(STAGES)), potential: v.oneOf(q, 'potential', ['HIGH', 'GOOD', 'LOW', 'NONE']),
    source: v.str(q, 'source', { max: 40 }), kind: v.oneOf(q, 'kind', ['REG', 'APPT', 'CONSULT', 'EVENT']), q: v.str(q, 'q', { max: 100 }),
    sort: v.oneOf(q, 'sort', ['recent', 'score', 'touches']), mine: q.mine === '1', consent: q.consent === '1', actorId: req.user.id,
  });
  const phoneParam = (req) => v.phone(req.params, 'phone', { required: true });
  r.get('/', ah(async (req, res) => {
    const size = v.int(req.query, 'size', { min: 10, max: 200 }) ?? 50;
    const page = v.int(req.query, 'page', { min: 1, max: 100000 }) ?? 1;
    res.json({ page, size, ...(await prospectService.list(filterOf(req.query, req), { limit: size, offset: (page - 1) * size })) });
  }));
  r.get('/export', ah(async (req, res) => {
    const format = v.oneOf(req.query, 'format', ['csv', 'xlsx']) || 'xlsx';
    const items = await prospectService.exportRows(filterOf(req.query, req), { actor: req.user, ip: req.ip });
    const name = `thi-sinh-tiem-nang_${new Date().toISOString().slice(0, 10)}`;
    if (format === 'csv') {
      const lines = [COLUMNS.map(([h]) => h), ...items.map(rowOf)].map((row) => row.map(csvCell).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
      return res.send(`﻿${lines.join('\r\n')}`);
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'HHT Tuyển sinh';
    const ws = wb.addWorksheet('Thí sinh tiềm năng', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(COLUMNS.map(([h]) => h));
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    head.eachCell((cell) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFC8102E' } }; });
    items.forEach((x, i) => ws.addRow(rowOf(x, i)));
    COLUMNS.forEach(([, w], i) => { ws.getColumn(i + 1).width = w; });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1 + items.length, column: COLUMNS.length } };
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }));
  r.post('/campaign', requirePermission('CAMPAIGN_SEND'), ah(async (req, res) => {
    const phones = v.strArray(req.body, 'phones', { label: 'Danh sách số điện thoại', maxItems: 2000, maxLength: 15, pattern: /^0\d{9}$/ });
    res.json(await prospectService.sendCampaign(phones, { actor: req.user, ip: req.ip }));
  }));
  r.get('/:phone/timeline', ah(async (req, res) => res.json({ items: await prospectService.timeline(phoneParam(req)) })));
  r.put('/:phone', ah(async (req, res) => {
    const has = (k) => Object.prototype.hasOwnProperty.call(req.body || {}, k);
    res.json(await prospectService.update(phoneParam(req), {
      stage: has('stage') ? v.oneOf(req.body, 'stage', Object.keys(STAGES), { required: true }) : undefined,
      note: has('note') ? (v.str(req.body, 'note', { label: 'Ghi chú', max: 2000 }) || '') : undefined,
      assignedTo: has('assignedTo') ? v.int(req.body, 'assignedTo', { min: 1 }) : undefined,
    }, { actor: req.user, ip: req.ip }));
  }));
  return r;
};
