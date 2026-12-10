'use strict';
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const recommendationRepository = require('../repositories/recommendationRepository');

module.exports = function recommendRoutes({ db, recommendService, surveyService, visitorHash, limits }) {
  const r = express.Router();
  // Khảo sát 2 tầng (trang Gợi ý ngành): stage 1 = định hướng nhóm ngành, stage 2 = chốt ngành và hệ học.
  r.get('/survey', ah(async (_req, res) => res.json(await surveyService.questionnaire())));
  r.post('/survey', limits.recommend, ah(async (req, res) => res.json(await surveyService.recommend({
    answers: req.body?.answers, stage: req.body?.stage === 2 ? 2 : 1, visitorHash: visitorHash(req),
  }))));
  r.get('/questionnaire', ah(async (_req, res) => res.json(await recommendService.questionnaire())));
  r.post('/', limits.recommend, ah(async (req, res) => {
    res.json(await recommendService.recommend({
      answers: req.body?.answers, sessionId: v.uuid(req.body, 'sessionId'), visitorHash: visitorHash(req),
    }));
  }));
  r.get('/:id', ah(async (req, res) => {
    const row = await recommendationRepository.findById(db, v.uuid(req.params, 'id', { required: true }));
    if (!row) throw new HttpError(404, 'Không tìm thấy kết quả gợi ý');
    res.json(row);
  }));
  return r;
};
