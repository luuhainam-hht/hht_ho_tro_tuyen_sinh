'use strict';
/**
 * API công khai (không đăng nhập) cho các tính năng nâng cấp 12/2026:
 *   /api/news            tin tức tuyển sinh đã đăng
 *   /api/media/:id       ảnh (ảnh ngành, ảnh tin) – cache 1 năm vì nội dung một id không đổi
 *   /api/consult         danh sách cán bộ nhận tư vấn + đăng ký tư vấn với cán bộ (trang Liên hệ)
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { CATEGORIES } = require('../services/newsService');

function newsRoutes({ newsService }) {
  const r = express.Router();
  r.get('/', ah(async (req, res) => res.json(await newsService.listPublic({
    category: v.oneOf(req.query, 'category', Object.keys(CATEGORIES)),
    q: v.str(req.query, 'q', { max: 100 }),
    page: v.int(req.query, 'page', { min: 1, max: 1000 }) || 1,
    size: v.int(req.query, 'size', { min: 1, max: 30 }) || undefined,
  }))));
  r.get('/:slug', ah(async (req, res) => res.json({ post: await newsService.detail(v.str(req.params, 'slug', { required: true, max: 120, pattern: /^[a-z0-9-]+$/ })) })));
  return r;
}

function mediaRoutes({ mediaService }) {
  const r = express.Router();
  r.get('/:id', ah(async (req, res) => {
    const m = await mediaService.get(v.idParam(req.params));
    res.set('Content-Type', m.mime);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(m.data);
  }));
  return r;
}

function consultRoutes({ consultService, limits }) {
  const r = express.Router();
  r.get('/advisors', ah(async (req, res) => res.json(await consultService.advisors({ level: v.str(req.query, 'level', { max: 30 }) }))));
  r.post('/', limits.handoff, ah(async (req, res) => {
    const cardId = req.body?.cardId ? v.int(req.body, 'cardId', { min: 1 }) : null;
    res.status(201).json(await consultService.create({
      cardId,
      level: v.str(req.body, 'level', { max: 30 }),
      majorCode: v.str(req.body, 'majorCode', { max: 60 }),
      contactName: v.str(req.body, 'contactName', { label: 'Họ và tên', required: true, min: 2, max: 80 }),
      contactPhone: v.phone(req.body, 'contactPhone', { required: true }),
      contactEmail: v.email(req.body, 'contactEmail'),
      question: v.str(req.body, 'question', { label: 'Nội dung cần tư vấn', max: 1000 }),
      consent: v.bool(req.body, 'consent', { fallback: false }),
      channel: v.oneOf(req.body, 'channel', ['CONTACT', 'RECOMMEND']) || 'CONTACT',
    }, { ip: req.ip }));
  }));
  return r;
}

module.exports = { newsRoutes, mediaRoutes, consultRoutes };
