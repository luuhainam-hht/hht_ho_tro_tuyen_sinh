'use strict';
/**
 * Nhật ký thao tác cho các phòng ban (tab "Nhật ký thao tác"):
 *   - Quản trị hệ thống: mọi nhật ký.
 *   - Lãnh đạo, Phòng Tuyển sinh: mọi thao tác nghiệp vụ tuyển sinh (ngành, hệ, kinh phí, mục cẩm nang, lịch hẹn – tiếp nhận,
 *     check-in, hủy, giới hạn ngày –, hỏi đáp, câu hỏi chờ cán bộ, kho tri thức, tham số liên hệ/đặt lịch/gợi ý ngành).
 *     KHÔNG gồm tài khoản cán bộ, khóa AI, tham số kỹ thuật.
 *   - Cán bộ Khoa, Cán bộ tư vấn: chỉ thao tác của chính mình.
 * Thời gian hiển thị "HH:mm dd/mm/yyyy" theo giờ Việt Nam; xuất CSV.
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requirePermission } = require('../middleware/auth');
const auditRepository = require('../repositories/auditRepository');
const { CONTACT_KEYS } = require('./adminMajorRoutes');
const { APPOINTMENT_SETTING_KEYS, vnDateTime } = require('./adminAppointmentRoutes');

const ADMISSION_TARGETS = ['MAJOR', 'ADMISSION_ITEM', 'APPOINTMENT', 'LEVEL', 'FEE', 'RECOMMEND', 'FAQ', 'HANDOFF', 'KB_DOCUMENT', 'CONFIG', 'CONTACT_CARD', 'REGISTRATION', 'IMPORT'];
const ADMISSION_CONFIG_KEYS = [...CONTACT_KEYS, ...APPOINTMENT_SETTING_KEYS, 'RECOMMEND_PRIORITY_BOOST', 'RECOMMEND_TOP_N', 'RECOMMEND_WEIGHTS'];
const FULL_ACCESS = ['SUPER_ADMIN'];
const OFFICE_ACCESS = ['LEADER', 'ADMISSION_OFFICE'];

function scopeOf(user) {
  if (FULL_ACCESS.includes(user.role)) return { targetTypes: null, configKeys: null, forcedActor: null };
  if (OFFICE_ACCESS.includes(user.role)) return { targetTypes: ADMISSION_TARGETS, configKeys: ADMISSION_CONFIG_KEYS, forcedActor: null };
  return { targetTypes: ADMISSION_TARGETS, configKeys: ADMISSION_CONFIG_KEYS, forcedActor: user.id };
}

const csvCell = (x) => {
  let s = String(x ?? '');
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

module.exports = function adminAuditRoutes({ db, verifyAuditChain, auditSeal }) {
  const r = express.Router();
  r.use(requirePermission('AUDIT_VIEW'));

  function filterOf(req) {
    const scope = scopeOf(req.user);
    const mine = v.bool(req.query, 'mine', { fallback: false });
    return {
      scope,
      filter: {
        targetTypes: scope.targetTypes, configKeys: scope.configKeys,
        actorId: scope.forcedActor || (mine ? req.user.id : v.int(req.query, 'actorId', { min: 1 })),
        action: v.str(req.query, 'action', { max: 60, pattern: /^[A-Z_]+$/ }),
        targetType: v.str(req.query, 'targetType', { max: 30, pattern: /^[A-Z_]+$/ }),
        from: v.date(req.query, 'from'), to: v.date(req.query, 'to'), q: v.str(req.query, 'q', { max: 100 }),
      },
    };
  }

  r.get('/', ah(async (req, res) => {
    const { scope, filter } = filterOf(req);
    const size = v.int(req.query, 'size', { min: 10, max: 200 }) ?? 50;
    const page = v.int(req.query, 'page', { min: 1, max: 100000 }) ?? 1;
    const [data, facets] = await Promise.all([
      auditRepository.search(db, filter, { limit: size, offset: (page - 1) * size }),
      auditRepository.facets(db, { targetTypes: scope.targetTypes, configKeys: scope.configKeys, actorId: scope.forcedActor }),
    ]);
    res.json({ page, size, ...data, facets, scope: scope.forcedActor ? 'OWN' : scope.targetTypes ? 'ADMISSION' : 'ALL', me: req.user.id });
  }));

  /** Tình trạng niêm phong nhật ký (Quản trị, Lãnh đạo): lần kiểm tra gần nhất + mốc hiện tại. */
  const INTEGRITY_ROLES = ['SUPER_ADMIN', 'LEADER'];
  const integrityGuard = (req, res, next) => (INTEGRITY_ROLES.includes(req.user.role) ? next() : res.status(403).json({ error: 'Chỉ Quản trị hệ thống và Lãnh đạo xem được' }));
  r.get('/integrity', integrityGuard, ah(async (req, res) => {
    const { rows } = await db.query("SELECT key, value FROM notify_state WHERE key IN ('audit_verify', 'audit_anchor')");
    const get = (k) => { try { return JSON.parse(rows.find((x) => x.key === k)?.value || 'null'); } catch { return null; } };
    res.json({ last: get('audit_verify'), telegramAnchor: get('audit_anchor'), current: await auditSeal.anchor() });
  }));
  r.post('/verify', integrityGuard, ah(async (req, res) => {
    res.json(await verifyAuditChain({ source: 'manual', actorId: req.user.id }));
  }));

  r.get('/export', ah(async (req, res) => {
    const { filter } = filterOf(req);
    const { items } = await auditRepository.search(db, filter, { limit: 20000, offset: 0 });
    await auditRepository.insert(db, { actorId: req.user.id, action: 'AUDIT_EXPORT', targetType: 'SYSTEM', targetId: 'audit', payload: { from: filter.from || null, to: filter.to || null, rows: items.length }, ip: req.ip });
    const head = ['Thời gian', 'Người thao tác', 'Tài khoản', 'Thao tác', 'Loại đối tượng', 'Đối tượng', 'Lý do', 'Chi tiết', 'IP'];
    const lines = [head, ...items.map((a) => [vnDateTime(a.created_at), a.actor_name || 'Hệ thống', a.actor_username || '', a.action, a.target_type, a.target_id || '',
      a.reason || '', JSON.stringify(a.payload || {}), a.ip || ''])].map((row) => row.map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="nhat-ky-thao-tac_${filter.from || 'dau'}_${filter.to || 'nay'}.csv"`);
    res.send(`﻿${lines.join('\r\n')}`);
  }));
  return r;
};

module.exports.scopeOf = scopeOf;
