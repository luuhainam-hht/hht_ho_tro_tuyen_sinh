'use strict';
/**
 * Khảo sát gợi ý ngành 2 tầng (thay bài trắc nghiệm 18 câu trên trang Gợi ý ngành; API cũ /api/recommend vẫn giữ).
 *  Tầng 1 (định hướng): lọc cứng theo trình độ (lớp 9/12) rồi chấm điểm
 *      interest  – ngành thuộc lĩnh vực/khoa em quan tâm
 *      subject   – môn thế mạnh khớp trọng số môn của ngành
 *      work      – kiểu công việc em thích khớp môi trường làm việc của ngành
 *      priority  – yếu tố quan trọng nhất (dễ xin việc, thu nhập, hỗ trợ học phí, học ngắn, đam mê)
 *  Tầng 2 (chốt ngành): lọc cứng theo hệ em chọn; chấm thêm hình thức đào tạo, tuyển dụng ngay, thu nhập khởi điểm.
 * Lõi chấm điểm là hàm thuần, tất định, giải thích được từng lý do; AI không đổi thứ hạng.
 */
const { HttpError } = require('../utils/httpError');
const { uuid } = require('../utils/crypto');
const { LEVELS, LEVEL_LIST, LEVEL_SHORT } = require('../constants/catalog');
const { EDUCATION, SUBJECTS, WORK_STYLES } = require('../constants/recommendQuestionnaire');
const { INCOME_FLOOR, TOPIC_QUESTIONS, TRAINING_FORMS } = require('../constants/surveyDefaults');
const { subjectMatch, allowedLevelsFor, priorityBonus } = require('./recommendService');
const recommendationRepository = require('../repositories/recommendationRepository');

const DEFAULT_WEIGHTS = { interest: 0.4, subject: 0.2, work: 0.2, priority: 0.2, tier2: 0.3 };
const PRIORITY_LABEL = { JOB: 'dễ xin việc', INCOME: 'thu nhập cao', SUPPORT: 'được hỗ trợ học phí', SHORT: 'thời gian học ngắn', PASSION: 'đúng sở thích' };
const round = (x) => Math.round(x * 100);
const millions = (n) => `${(n / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu`;

const hasSupport = (m) => Boolean(m.state_support || m.enterprise_support || m.support_mode === 'CUSTOM');
const formsOf = (m) => {
  const f = new Set(m.training_forms?.length ? m.training_forms : ['FULLTIME']);
  if ((m.levels || []).includes('SO_CAP')) f.add('SHORT_COURSE');
  return f;
};

function priorityScore(m, priority, interestPart) {
  switch (priority) {
    case 'JOB': return m.job_placement ? 1 : (m.recommend_priority ? 0.75 : 0.45);
    case 'INCOME': return m.salary_max ? Math.min(1, m.salary_max / 12_000_000) : 0.5;
    case 'SUPPORT': return hasSupport(m) ? 1 : 0.3;
    case 'SHORT': return m.levels.includes('SO_CAP') ? 1 : (m.levels.includes('TRUNG_CAP') ? 0.75 : 0.4);
    case 'PASSION': return interestPart;
    default: return 0.5;
  }
}

/**
 * Chấm điểm (hàm thuần). answers = { education, subjects[], interests[] (tên khoa), workStyles[], priority,
 *   level?, trainingForm?, placement?, income? }; stage 1 | 2.
 */
function scoreSurvey({ answers, majors, weights = DEFAULT_WEIGHTS, stage = 1, topN = 3, boost = 0 }) {
  const w = { ...DEFAULT_WEIGHTS, ...(weights || {}) };
  const allowed = allowedLevelsFor(answers.education);
  const wantLevel = stage === 2 && answers.level && answers.level !== 'ANY' ? answers.level : null;
  const interests = new Set(answers.interests || []);
  const subjects = new Set(answers.subjects || []);
  const works = new Set(answers.workStyles || []);
  const ratings = subjects.size ? Object.fromEntries(Object.keys(SUBJECTS).map((k) => [k, subjects.has(k) ? 5 : 2])) : {};
  const maxQuota = Math.max(0, ...majors.map((m) => m.total_quota || 0));
  const t1sum = w.interest + w.subject + w.work + w.priority || 1;
  const out = [];
  for (const m of majors) {
    let levels = (m.levels || []).filter((l) => allowed.includes(l));
    if (wantLevel) levels = levels.filter((l) => l === wantLevel);
    if (!levels.length) continue;
    const interest = interests.size ? (interests.has(m.faculty) ? 1 : 0.1) : 0.5;
    const subject = subjects.size ? subjectMatch(ratings, m.subject_weights) : 0.5;
    const work = works.size ? ((m.work_styles || []).some((x) => works.has(x)) ? 1 : 0.25) : 0.5;
    const prio = answers.priority ? priorityScore(m, answers.priority, interest) : 0.5;
    const t1 = (w.interest * interest + w.subject * subject + w.work * work + w.priority * prio) / t1sum;
    const parts = { interest: round(interest), subject: round(subject), work: round(work), priority: round(prio) };
    let total = t1;
    if (stage === 2) {
      const t2parts = [];
      if (answers.trainingForm && answers.trainingForm !== 'ANY') t2parts.push(formsOf(m).has(answers.trainingForm) ? 1 : 0.35);
      if (answers.placement === 'YES') t2parts.push(m.job_placement ? 1 : 0.35);
      if (answers.income && INCOME_FLOOR[answers.income] !== undefined) {
        const floor = INCOME_FLOOR[answers.income];
        t2parts.push(!floor ? 1 : (m.salary_max ? (m.salary_max >= floor ? 1 : 0.3) : 0.55));
      }
      const t2 = t2parts.length ? t2parts.reduce((s, x) => s + x, 0) / t2parts.length : 0.6;
      parts.fit = round(t2);
      total = (1 - w.tier2) * t1 + w.tier2 * t2;
    }
    total = Math.min(1, total + priorityBonus(m, boost, maxQuota));
    out.push({ major: m, levels, parts, score: Math.round(total * 1000) / 10 });
  }
  out.sort((a, b) => b.score - a.score || a.major.name.localeCompare(b.major.name));
  return out.slice(0, topN);
}

function reasons(r, answers, stage) {
  const m = r.major;
  const list = [];
  if ((answers.interests || []).includes(m.faculty)) list.push(`Thuộc lĩnh vực em quan tâm (Khoa ${m.faculty}).`);
  const strong = Object.keys(m.subject_weights || {}).filter((k) => (answers.subjects || []).includes(k) && m.subject_weights[k] >= 0.5);
  if (strong.length) list.push(`Cần thế mạnh môn ${strong.map((k) => SUBJECTS[k]).join(', ')} – đúng môn em học tốt.`);
  const ws = (m.work_styles || []).filter((x) => (answers.workStyles || []).includes(x));
  if (ws.length) list.push(`Môi trường làm việc: ${ws.map((x) => WORK_STYLES[x].toLowerCase()).join(', ')}.`);
  const p = answers.priority;
  if (p === 'JOB' && m.job_placement) list.push('Doanh nghiệp tuyển dụng ngay sau tốt nghiệp.');
  if (p === 'INCOME' && m.salary_max) list.push(`Thu nhập khởi điểm tham khảo ${m.salary_min ? `${millions(m.salary_min)} – ` : 'đến '}${millions(m.salary_max)}/tháng.`);
  if (p === 'SUPPORT' && hasSupport(m)) list.push(m.support_mode === 'CUSTOM' ? `Hỗ trợ học phí: ${m.support_custom}` : `Được hỗ trợ học phí${m.state_support ? ` (Nhà nước ${m.state_support})` : ''}${m.enterprise_support ? ` (doanh nghiệp ${m.enterprise_support})` : ''}.`);
  if (p === 'SHORT' && m.levels.includes('SO_CAP')) list.push('Có hệ Sơ cấp học ngắn hạn (3–6 tháng).');
  if (stage === 2) {
    if (answers.placement === 'YES' && m.job_placement && p !== 'JOB') list.push('Có doanh nghiệp tuyển dụng ngay sau tốt nghiệp.');
    if (answers.trainingForm && formsOf(m).has(answers.trainingForm)) list.push(`Có hình thức ${TRAINING_FORMS[answers.trainingForm]?.toLowerCase()}.`);
  }
  if (r.major.recommend_priority) list.push('Ngành Nhà trường đang ưu tiên tuyển sinh, nhu cầu việc làm cao.');
  list.push(`Hệ em có thể học: ${r.levels.map((l) => LEVEL_SHORT[l] || l).join(', ')}.`);
  return list;
}

function createSurveyService({ db, configService, siteContentService, quotaService = null, llm = null, logger = console }) {
  /** Bảng hỏi cho trang công khai: điền lựa chọn tự động (khoa, hệ), bỏ lựa chọn bị ẩn. */
  async function questionnaire() {
    const s = siteContentService.survey();
    const year = configService.get('CURRENT_ADMISSION_YEAR');
    const { rows: fac } = await db.query('SELECT faculty, COUNT(*)::int AS n FROM majors WHERE is_active AND admission_year = ? AND cardinality(levels) > 0 GROUP BY faculty ORDER BY faculty', [year]);
    const { rows: dur } = await db.query('SELECT level, string_agg(DISTINCT duration, \' / \') AS d FROM major_programs WHERE duration IS NOT NULL GROUP BY level');
    const durations = Object.fromEntries(dur.map((r) => [r.level, r.d]));
    const fill = (q) => {
      let options = q.options;
      if (q.dynamic === 'faculties') options = fac.map((f) => ({ value: f.faculty, label: q.overrides?.[f.faculty]?.label || f.faculty, active: q.overrides?.[f.faculty]?.active !== false, count: f.n }));
      if (q.dynamic === 'levels') {
        options = LEVEL_LIST.filter((l) => l.isActive !== false).map((l) => {
          const d = durations[l.code] ? ` – ${durations[l.code].split(' / ')[0]}` : '';
          return { value: l.code, label: q.overrides?.[l.code]?.label || `${l.name}${d}`, active: q.overrides?.[l.code]?.active !== false, educationLevels: l.educationLevels || [] };
        });
        options.push({ value: 'ANY', label: 'Chưa rõ, hệ nào phù hợp cũng được', active: true, educationLevels: ['THCS', 'THPT', 'HIGHER'] });
      }
      const { overrides: _o, ...rest } = q;
      return { ...rest, options: options.filter((x) => x.active !== false) };
    };
    return {
      tier1: { ...s.tier1, questions: s.tier1.questions.filter((q) => !q.hidden).map(fill) },
      tier2: { ...s.tier2, questions: s.tier2.questions.filter((q) => !q.hidden).map(fill) },
      topicQuestions: Object.fromEntries((s.tier2.questions.find((q) => q.id === 'consultTopics')?.options || []).map((o) => [o.value, o.question || TOPIC_QUESTIONS[o.value] || ''])),
    };
  }

  function validate(a, stage) {
    if (!a || typeof a !== 'object') throw new HttpError(400, 'Thiếu câu trả lời');
    if (!EDUCATION[a.education]) throw new HttpError(400, 'Em hãy cho biết đã tốt nghiệp lớp 9 hay lớp 12');
    const arr = (k, allowedFn, max = 20) => {
      const v = a[k] === undefined ? [] : a[k];
      if (!Array.isArray(v) || v.length > max || !v.every((x) => typeof x === 'string' && x.length <= 120 && allowedFn(x))) throw new HttpError(400, 'Câu trả lời không hợp lệ');
      return [...new Set(v)];
    };
    const clean = {
      education: a.education,
      subjects: arr('subjects', (x) => Boolean(SUBJECTS[x])),
      interests: arr('interests', () => true, 30),
      workStyles: arr('workStyles', (x) => Boolean(WORK_STYLES[x])),
      priority: a.priority && PRIORITY_LABEL[a.priority] ? a.priority : null,
    };
    if (stage === 2) {
      if (a.level && a.level !== 'ANY') {
        if (!LEVELS[a.level]) throw new HttpError(400, 'Hệ đào tạo không hợp lệ');
        if (!allowedLevelsFor(a.education).includes(a.level)) throw new HttpError(400, `Với trình độ hiện tại, em chưa học được hệ ${LEVEL_SHORT[a.level]}. Em chọn hệ khác nhé.`);
      }
      clean.level = a.level || 'ANY';
      clean.trainingForm = ['FULLTIME', 'WORK_STUDY', 'SHORT_COURSE', 'ANY'].includes(a.trainingForm) ? a.trainingForm : null;
      clean.placement = ['YES', 'NO', 'UNSURE'].includes(a.placement) ? a.placement : null;
      clean.income = INCOME_FLOOR[a.income] !== undefined ? a.income : null;
      clean.consultTopics = arr('consultTopics', (x) => /^[A-Z0-9_]{2,32}$/.test(x));
      clean.question = typeof a.question === 'string' ? a.question.trim().slice(0, 500) : '';
    }
    return clean;
  }

  async function majorsForScoring() {
    const year = configService.get('CURRENT_ADMISSION_YEAR');
    const { rows } = await db.query(
      `SELECT m.code, m.name, m.faculty, m.levels, m.riasec_profile, m.subject_weights, m.work_styles, m.state_support, m.enterprise_support,
              m.support_mode, m.support_custom, m.duration, m.career_paths, m.recommend_priority, m.salary_min, m.salary_max, m.job_placement,
              m.training_forms, m.cover_media_id, m.description,
              COALESCE(m.quota_limit, (SELECT SUM(COALESCE(p.quota_cs1, 0) + COALESCE(p.quota_cs2, 0) + COALESCE(p.quota_cs3, 0)) FROM major_programs p WHERE p.major_code = m.code), 0)::int AS total_quota
         FROM majors m WHERE m.is_active AND m.admission_year = ? AND cardinality(m.levels) > 0`, [year],
    );
    if (quotaService) {
      const st = await quotaService.statusMap(rows.map((m) => m.code));
      return rows.filter((m) => st.get(m.code)?.status !== 'FULL');
    }
    return rows;
  }

  async function recommend({ answers, stage = 1, visitorHash = null }) {
    const st = stage === 2 ? 2 : 1;
    const a = validate(answers, st);
    const majors = await majorsForScoring();
    const topN = st === 1 ? Math.max(5, configService.getOr('RECOMMEND_TOP_N', 3) + 2) : configService.getOr('RECOMMEND_TOP_N', 3);
    const results = scoreSurvey({ answers: a, majors, weights: configService.getOr('RECOMMEND_SURVEY_WEIGHTS', DEFAULT_WEIGHTS), stage: st, topN, boost: configService.getOr('RECOMMEND_PRIORITY_BOOST', 0) });
    const output = results.map((r) => ({
      majorCode: r.major.code, name: r.major.name, faculty: r.major.faculty, levels: r.levels, score: r.score, parts: r.parts,
      reasons: reasons(r, a, st), careers: r.major.career_paths || [], coverUrl: r.major.cover_media_id ? `/api/media/${r.major.cover_media_id}` : null,
      salary: r.major.salary_max ? { min: r.major.salary_min, max: r.major.salary_max } : null, jobPlacement: r.major.job_placement,
      description: (r.major.description || '').slice(0, 220),
    }));
    let explanation = null;
    if (st === 2 && output.length && llm?.available?.() && configService.getOr('AI_RECOMMEND_EXPLAIN', true)) {
      try {
        const { buildRecommendExplainPrompt } = require('./ai/promptBuilder');
        const p = buildRecommendExplainPrompt({
          results: output.map((o) => ({ ten_nganh: o.name, khoa: o.faculty, ly_do: o.reasons })),
          answersSummary: `Trình độ: ${EDUCATION[a.education].label}; quan tâm: ${a.interests.join(', ') || 'chưa chọn'}; yếu tố quan trọng: ${PRIORITY_LABEL[a.priority] || 'chưa chọn'}`,
        });
        explanation = (await llm.generate({ system: p.system, prompt: p.prompt, maxTokens: 400, task: 'RECOMMEND' })).text || null;
      } catch (err) { logger.warn('[survey] AI giải thích lỗi:', err.message); }
    }
    const id = uuid();
    await recommendationRepository.insert(db, {
      id, sessionId: null, visitorHash, answers: { survey: true, stage: st, ...a }, riasecScores: {},
      results: output.map(({ majorCode, score, parts, reasons: rs }) => ({ majorCode, score, parts, reasons: rs })), explanation,
    }).catch((err) => logger.warn('[survey] không lưu được phiên:', err.message));
    return { id, stage: st, results: output, explanation };
  }

  return { questionnaire, recommend };
}

module.exports = { createSurveyService, scoreSurvey, DEFAULT_WEIGHTS };
