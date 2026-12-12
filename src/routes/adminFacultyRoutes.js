'use strict';
/**
 * Hồ sơ khoa đào tạo (mount /api/admin/faculties) – quyền MAJOR_MANAGE; Cán bộ Khoa chỉ thấy/sửa khoa của mình.
 *   GET  /               danh sách khoa + mức đầy đủ
 *   PUT  /:name          lưu hồ sơ khoa
 *   POST /ai-parse       dán đoạn giới thiệu khoa -> AI tách thành các trường (chưa lưu)
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const { FACULTY_SCOPED_ROLES } = require('../constants/roles');

const scopeOf = (user) => (FACULTY_SCOPED_ROLES.includes(user.role) ? user.faculty || '__none__' : null);

module.exports = function adminFacultyRoutes({ facultyService }) {
  const r = express.Router();
  r.use(requirePermission('MAJOR_MANAGE'));
  r.get('/', ah(async (req, res) => res.json({ items: await facultyService.adminList(scopeOf(req.user)), groups: facultyService.GROUPS })));
  r.post('/ai-parse', ah(async (req, res) => res.json(await facultyService.aiParse(v.str(req.body, 'text', { label: 'Nội dung', required: true, max: 20000 })))));
  r.put('/:name', ah(async (req, res) => res.json(await facultyService.save(v.str(req.params, 'name', { required: true, max: 100 }), req.body || {},
    { actor: req.user, ip: req.ip, scope: scopeOf(req.user) }))));
  return r;
};
