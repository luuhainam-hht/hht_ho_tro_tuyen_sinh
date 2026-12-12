'use strict';
/** M3 – Cẩm nang tuyển sinh số (công khai, chỉ đọc). */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { LEVELS, AUDIENCES } = require('../constants/catalog');

const { sendPhoto } = require('./adminContactCardRoutes');

module.exports = function handbookRoutes({ popularQuestionService = null, handbookService, contactCardService, facultyService = null }) {
  const r = express.Router();
  if (facultyService) {
    r.get('/faculties', ah(async (_req, res) => res.json({ items: await facultyService.publicList() })));
    r.get('/faculties/:name', ah(async (req, res) => res.json({ faculty: await facultyService.publicProfile(v.str(req.params, 'name', { required: true, max: 100 })) })));
  }
  r.get('/overview', ah(async (_req, res) => res.json(await handbookService.overview())));
  r.get('/majors', ah(async (req, res) => res.json({
    majors: await handbookService.listMajors({
      level: v.oneOf(req.query, 'level', Object.keys(LEVELS)),
      faculty: v.str(req.query, 'faculty', { max: 100 }),
      q: v.str(req.query, 'q', { max: 100 }),
      support: v.oneOf(req.query, 'support', ['STATE', 'ENTERPRISE']),
    }),
  })));
  r.get('/majors/:code', ah(async (req, res) => res.json({ major: await handbookService.majorDetail(v.str(req.params, 'code', { required: true, max: 60 })) })));
  r.get('/checklist', ah(async (req, res) => res.json({
    items: await handbookService.checklist({
      audience: v.oneOf(req.query, 'audience', Object.keys(AUDIENCES), { required: true, label: 'Đối tượng' }),
      majorCode: v.str(req.query, 'majorCode', { max: 60 }),
    }),
  })));
  r.get('/schedule', ah(async (_req, res) => res.json({ items: await handbookService.schedule() })));
  r.get('/contacts', ah(async (_req, res) => res.json({ items: await handbookService.contacts() })));
  // Thẻ cán bộ tư vấn (ảnh, số gọi/Zalo) do Phòng Tuyển sinh và chính cán bộ cập nhật.
  r.get('/contact-cards', ah(async (_req, res) => res.json({ cards: await contactCardService.listPublic() })));
  r.get('/contact-cards/:id/photo', ah(async (req, res) => {
    const p = await contactCardService.photo(v.idParam(req.params));
    // URL có ?v=<phiên bản ảnh>: đổi ảnh là đổi URL -> cache dài hạn an toàn.
    sendPhoto(res, p, { cache: String(req.query.v) === String(p.version) ? 'public, max-age=31536000, immutable' : 'public, max-age=300' });
  }));
  // Câu hỏi nhanh trang chủ: câu thí sinh hỏi nhiều nhất (popularQuestionService), cache ngắn ở trình duyệt.
  r.get('/popular-questions', ah(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300');
    res.json(popularQuestionService ? await popularQuestionService.forHome() : { mode: 'MANUAL', items: [] });
  }));
  r.get('/roadmap', ah(async (req, res) => res.json(await handbookService.roadmap({ majorCode: v.str(req.query, 'major', { max: 60 }) }))));
  r.get('/fees', ah(async (_req, res) => res.json(await handbookService.commonFees())));
  r.get('/info', ah(async (_req, res) => res.json(await handbookService.info())));
  r.get('/guide', ah(async (_req, res) => res.json({ steps: await handbookService.guideSteps() })));
  r.get('/faq', ah(async (_req, res) => res.json({ items: await handbookService.faqByTopic() })));
  r.get('/sources', ah(async (_req, res) => res.json({ items: await handbookService.sources() })));
  return r;
};
