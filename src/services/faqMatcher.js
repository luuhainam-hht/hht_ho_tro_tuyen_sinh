'use strict';
/**
 * Bước (c): khớp câu hỏi với FAQ đã duyệt -> trả NGUYÊN VĂN đáp án (không gọi LLM).
 *  - Có embedding (câu hỏi + FAQ): cosine ≥ FAQ_MATCH_SCORE.
 *  - Chưa có (chưa cấu hình key, hoặc LLM lỗi): độ giống từ khóa ≥ FAQ_LEXICAL_MATCH_SCORE,
 *    so với câu hỏi chính và từng "cách hỏi khác" (lấy điểm cao nhất).
 * Danh sách FAQ cache theo kb_version: duyệt/sửa FAQ là cache tự làm mới.
 */
const { features, setCosine, keywords } = require('../utils/textNormalize');
const { dot } = require('./ai/llmClient');
const faqRepository = require('../repositories/faqRepository');

/**
 * Độ giống từ khóa = trung bình của (a) cosine tập đặc trưng và (b) tỉ lệ từ khóa của câu hỏi có trong FAQ,
 * tính theo trọng số IDF (từ hiếm như "email", "fanpage", "khoa" nặng hơn từ phổ biến như "tuyển sinh").
 * Chỉ dùng cosine thì FAQ ngắn ("Hệ 9+ là gì?") luôn thắng FAQ đúng ý nhưng dài hơn
 * ("Hệ 9+ có những ngành nào, chỉ tiêu bao nhiêu?") khi hỏi "Hệ 9+ có những ngành nào?".
 */
const FAQ_OPTS = { questionWords: false };

function lexicalScore(qFeat, qWords, f, idf) {
  const cos = setCosine(qFeat, f);
  if (!qWords.size) return cos;
  let all = 0;
  let hit = 0;
  for (const w of qWords) {
    const wt = idf(w);
    all += wt;
    if (f.has(w)) hit += wt;
  }
  return (cos + hit / all) / 2;
}

function createFaqMatcher({ db, configService }) {
  let cache = { version: null, entries: [], idf: () => 1 };

  async function load(kbVersion) {
    if (cache.version === kbVersion) return cache.entries;
    const rows = await faqRepository.listApproved(db, configService.get('CURRENT_ADMISSION_YEAR'));
    const entries = rows.map((r) => ({
      ...r,
      featureSets: [r.question, ...(r.variants || [])].map((t) => features(t, FAQ_OPTS)).filter((s) => s.size),
    }));
    // Tần suất từ trên toàn bộ FAQ (mỗi FAQ tính 1 lần, gồm cả các cách hỏi khác).
    const df = new Map();
    for (const e of entries) {
      const words = new Set();
      for (const f of e.featureSets) for (const w of f) if (!w.includes('_')) words.add(w);
      for (const w of words) df.set(w, (df.get(w) || 0) + 1);
    }
    const n = entries.length;
    // Từ không có trong FAQ nào ("một tháng", lời chào…) tính trọng số thấp nhất: thường là từ đệm, không phải ý chính.
    const idf = (w) => (df.has(w) ? Math.log((n + 1) / (df.get(w) + 1)) + 1 : 1);
    cache = { version: kbVersion, entries, idf };
    return entries;
  }

  /** @returns {{faq, score, method}|null} kèm candidates (top 3) để gợi ý khi FALLBACK */
  async function match({ question, queryEmbedding = null, kbVersion }) {
    const entries = await load(kbVersion);
    const qFeat = features(question, FAQ_OPTS);
    const qWords = new Set(keywords(question, FAQ_OPTS));
    // Câu quá ngắn ("học phí?") vẫn khớp được, nhưng 1 từ khóa đơn lẻ dễ trùng nhầm -> phạt nhẹ.
    const shortPenalty = keywords(question).length <= 1 ? 0.85 : 1;
    const scored = entries.map((e) => {
      const lexical = Math.max(0, ...e.featureSets.map((f) => lexicalScore(qFeat, qWords, f, cache.idf))) * shortPenalty;
      const semantic = queryEmbedding && e.embedding ? dot(queryEmbedding, e.embedding) : null;
      return { faq: e, lexical, semantic };
    });
    const lexMin = configService.get('FAQ_LEXICAL_MATCH_SCORE');
    const semMin = configService.get('FAQ_MATCH_SCORE');
    let best = null;
    for (const s of scored) {
      const ok = (s.semantic !== null && s.semantic >= semMin) || s.lexical >= lexMin;
      if (!ok) continue;
      const score = s.semantic !== null ? Math.max(s.semantic, s.lexical) : s.lexical;
      // Xếp hạng: có vector thì trộn nghĩa (70%) với từ khóa (30%). Chỉ lấy điểm cao nhất của một trong hai thì
      // FAQ "gần nghĩa chung chung" thắng FAQ trùng đúng từ khóa: "Trường công hay tư?" từng khớp nhầm
      // "Lịch sử thành lập trường" (đánh giá có AI 06/12/2026).
      const rank = s.semantic !== null ? 0.7 * s.semantic + 0.3 * s.lexical : s.lexical;
      if (!best || rank > best.rank) best = { faq: s.faq, score, rank, method: s.semantic !== null && s.semantic >= semMin ? 'SEMANTIC' : 'LEXICAL' };
    }
    const candidates = scored
      .map((s) => ({ faq: s.faq, score: s.semantic ?? s.lexical }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .filter((c) => c.score > 0.25);
    if (best) delete best.rank;
    return { best, candidates };
  }

  return { match, invalidate: () => { cache = { version: null, entries: [], idf: () => 1 }; } };
}

module.exports = { createFaqMatcher };
