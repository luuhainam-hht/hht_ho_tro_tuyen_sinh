'use strict';
/**
 * Nhập liệu AI (IMPORT_DATA – Phòng Tuyển sinh, Quản trị):
 *   GET    /                   danh sách lô
 *   POST   /file               tải .xlsx/.csv/.docx/.pdf (multipart, trường "file")
 *   POST   /paste              { text, title }   dán bảng chép từ Excel
 *   POST   /command            { text }          yêu cầu bằng lời -> AI đổi thành dòng thay đổi (cần khóa AI)
 *   GET    /:id                lô + các dòng đã so với dữ liệu hiện có
 *   PUT    /:id/tables/:t      { kind, headerRow, mapping, globals }   đổi cách ghép cột
 *   PUT    /:id/rows           { keys, selected } chọn/bỏ chọn; { key, edits } sửa một dòng
 *   POST   /:id/apply          nạp các dòng đã chọn
 *   DELETE /:id                xóa lô (không đụng dữ liệu đã nạp)
 */
const express = require('express');
const multer = require('multer');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const { requirePermission, hasPermission } = require('../middleware/auth');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

module.exports = function adminImportRoutes({ importService }) {
  const r = express.Router();
  r.use(requirePermission('IMPORT_DATA'));
  const ctx = (req) => ({ actor: req.user, ip: req.ip });
  const id = (req) => v.idParam(req.params);

  r.get('/', ah(async (_req, res) => res.json({ items: await importService.list() })));
  r.post('/file', (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err) return next(new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'File tối đa 5 MB' : `Không nhận được file: ${err.message}`));
    return next();
  }), ah(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Chọn file .xlsx, .csv, .docx hoặc .pdf');
    const name = Buffer.from(req.file.originalname || 'du-lieu.xlsx', 'latin1').toString('utf8');
    res.status(201).json(await importService.createFromFile({ buffer: req.file.buffer, fileName: name, ...ctx(req) }));
  }));
  r.post('/paste', ah(async (req, res) => res.status(201).json(await importService.createFromPaste({
    text: v.str(req.body, 'text', { label: 'Bảng dán', required: true, max: 500000 }), title: v.str(req.body, 'title', { max: 200 }), ...ctx(req),
  }))));
  r.post('/command', ah(async (req, res) => res.status(201).json(await importService.createFromCommand({
    text: v.str(req.body, 'text', { label: 'Yêu cầu', required: true, max: 2000 }), ...ctx(req),
  }))));
  r.get('/:id', ah(async (req, res) => res.json(await importService.get(id(req)))));
  r.put('/:id/tables/:t', ah(async (req, res) => {
    const t = Number(req.params.t);
    if (!Number.isInteger(t) || t < 0 || t > 20) throw new HttpError(400, 'Bảng không hợp lệ');
    res.json(await importService.setTable(id(req), t, req.body || {}, ctx(req)));
  }));
  r.put('/:id/rows', ah(async (req, res) => {
    const b = req.body || {};
    const keys = Array.isArray(b.keys) ? b.keys.filter((k) => /^\d{1,2}:\d{1,5}$/.test(String(k))).map(String) : [];
    const key = b.key && /^\d{1,2}:\d{1,5}$/.test(String(b.key)) ? String(b.key) : null;
    res.json(await importService.setRows(id(req), { keys, selected: typeof b.selected === 'boolean' ? b.selected : undefined, key, edits: key ? b.edits : undefined }, ctx(req)));
  }));
  r.post('/:id/apply', ah(async (req, res) => res.json(await importService.apply(id(req), { ...ctx(req), can: (perm) => hasPermission(req.user, perm) }))));
  r.delete('/:id', ah(async (req, res) => res.json(await importService.discard(id(req), ctx(req)))));
  return r;
};
