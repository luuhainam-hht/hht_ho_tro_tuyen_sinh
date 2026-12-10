'use strict';
/**
 * Câu hỏi nhanh ở trang chủ lấy theo THỰC TẾ thí sinh hỏi (câu nào hỏi nhiều thì "nổi lên"), thay vì cố định.
 *
 * Nguồn (trong POPULAR_QUESTIONS_DAYS ngày gần nhất):
 *  1. Câu trả lời khớp một Hỏi đáp đã duyệt (chat_messages.faq_id) -> hiện CÂU HỎI CHUẨN của FAQ (đã được cán bộ duyệt).
 *  2. Câu thí sinh gõ, được trợ lý trả lời được (không phải "chưa có thông tin"/chuyển cán bộ, không bị chấm 👎),
 *     gom theo câu đã chuẩn hóa, chỉ lấy câu được ít nhất POPULAR_QUESTIONS_MIN_SESSIONS phiên khác nhau hỏi
 *     -> câu lẻ, câu có thông tin cá nhân (đã bị che [sđt], [email]…), đường link, chữ quá ngắn/dài không bao giờ hiện.
 * Xếp theo số phiên hỏi. Phòng Tuyển sinh ẩn được câu không muốn hiện (POPULAR_QUESTIONS_HIDDEN) và chọn chế độ:
 *  AUTO   – câu hỏi nhiều nhất; chưa đủ thì bù bằng câu nhập tay (Nội dung trang web › Trang chủ › Các câu hỏi nhanh)
 *  MIXED  – câu nhập tay (ghim) đứng trước, phần còn lại là câu hỏi nhiều
 *  MANUAL – chỉ câu nhập tay (như trước)
 * Kết quả giữ trong RAM 10 phút (trang chủ gọi nhiều, truy vấn gom nhóm không cần chạy mỗi lượt).
 */
const CACHE_MS = 10 * 60 * 1000;
const BAD = /(\[(sđt|email|cccd|số|phone|id)[^\]]*\]|https?:\/\/|www\.|\d{6,}|@)/i;

/** Khóa so trùng: chữ thường, bỏ dấu câu, gộp khoảng trắng (giữ dấu tiếng Việt). */
function normalizeQuestion(s) {
  return String(s || '').toLowerCase().normalize('NFC').replace(/[?!.,;:"'“”‘’()…\-–—]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Câu hiển thị: viết hoa chữ đầu, có dấu "?" cuối nếu là câu hỏi chưa có dấu kết thúc. */
function displayQuestion(s) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  t = t.charAt(0).toLocaleUpperCase('vi-VN') + t.slice(1);
  if (!/[?.!]$/.test(t)) t += '?';
  return t;
}

/** Câu thí sinh gõ có đủ "sạch" để hiện công khai không. */
function acceptable(text) {
  const t = String(text || '').trim();
  if (t.length < 8 || t.length > 90) return false;
  if (BAD.test(t)) return false;
  if (t.split(/\s+/).length < 3) return false;
  return true;
}

function createPopularQuestionService({ db, configService, siteContentService = null, logger = console }) {
  let cache = { at: 0, ranked: [] };
  const cfg = (k, d) => configService.getOr(k, d);
  const hiddenSet = () => new Set((Array.isArray(cfg('POPULAR_QUESTIONS_HIDDEN', [])) ? cfg('POPULAR_QUESTIONS_HIDDEN', []) : []).map(normalizeQuestion));
  const manual = () => String(siteContentService?.publicMap()['home.hero.chips'] || '').split('\n').map((x) => x.trim()).filter(Boolean);

  /** Bảng xếp hạng đầy đủ (chưa lọc câu bị ẩn) – dùng cho cả trang chủ và trang quản trị. */
  async function ranking({ force = false } = {}) {
    if (!force && Date.now() - cache.at < CACHE_MS) return cache.ranked;
    const days = Math.min(Math.max(Number(cfg('POPULAR_QUESTIONS_DAYS', 60)) || 60, 1), 365);
    const minSessions = Math.max(Number(cfg('POPULAR_QUESTIONS_MIN_SESSIONS', 3)) || 3, 1);
    const map = new Map(); // key -> { question, sessions, source }
    try {
      const [{ rows: faq }, { rows: chat }] = await Promise.all([
        db.query(
          `SELECT f.question, COUNT(DISTINCT m.session_id)::int AS n
             FROM chat_messages m JOIN faq_entries f ON f.id = m.faq_id
            WHERE m.role = 'ASSISTANT' AND m.faq_id IS NOT NULL AND f.status = 'APPROVED'
              AND m.created_at > now() - make_interval(days => ?) AND COALESCE(m.rating, 0) >= 0
            GROUP BY f.question`, [days],
        ),
        db.query(
          `SELECT u.content, u.session_id
             FROM chat_messages u
             JOIN LATERAL (SELECT a.source, a.rating FROM chat_messages a
                            WHERE a.session_id = u.session_id AND a.role = 'ASSISTANT' AND a.created_at >= u.created_at
                            ORDER BY a.created_at, a.id LIMIT 1) a ON TRUE
            WHERE u.role = 'USER' AND u.created_at > now() - make_interval(days => ?)
              AND char_length(u.content) BETWEEN 8 AND 90
              AND a.source IN ('RULE', 'FAQ', 'RAG', 'CACHE', 'WEB') AND COALESCE(a.rating, 0) >= 0
            ORDER BY u.created_at DESC LIMIT 20000`, [days],
        ),
      ]);
      for (const r of faq) {
        const key = normalizeQuestion(r.question);
        map.set(key, { question: displayQuestion(r.question), sessions: r.n, source: 'FAQ' });
      }
      // Câu tự gõ: đếm số PHIÊN khác nhau (một người hỏi lặp không làm câu nổi lên); giữ cách viết gặp nhiều nhất.
      const groups = new Map();
      for (const r of chat) {
        if (!acceptable(r.content)) continue;
        const key = normalizeQuestion(r.content);
        if (!key) continue;
        const g = groups.get(key) || { sessions: new Set(), forms: new Map() };
        g.sessions.add(r.session_id);
        const form = r.content.trim();
        g.forms.set(form, (g.forms.get(form) || 0) + 1);
        groups.set(key, g);
      }
      for (const [key, g] of groups) {
        if (g.sessions.size < minSessions) continue;
        const best = [...g.forms].sort((a, b) => b[1] - a[1])[0][0];
        const cur = map.get(key);
        if (cur) cur.sessions += g.sessions.size; // câu gõ trùng câu FAQ: cộng dồn, giữ câu chuẩn của FAQ
        else map.set(key, { question: displayQuestion(best), sessions: g.sessions.size, source: 'CHAT' });
      }
    } catch (err) {
      logger.warn('[popular] không tính được câu hỏi phổ biến:', err.message);
    }
    const ranked = [...map.entries()].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.sessions - a.sessions || a.question.localeCompare(b.question)).slice(0, 50);
    cache = { at: Date.now(), ranked };
    return ranked;
  }

  /** Câu hỏi nhanh cho trang công khai. */
  async function forHome() {
    const mode = cfg('POPULAR_QUESTIONS_MODE', 'AUTO');
    const count = Math.min(Math.max(Number(cfg('POPULAR_QUESTIONS_COUNT', 5)) || 5, 1), 10);
    const pinned = manual().map((q) => ({ question: q, source: 'PINNED' }));
    if (mode === 'MANUAL') return { mode, items: pinned.slice(0, count) };
    const hidden = hiddenSet();
    const popular = (await ranking()).filter((r) => !hidden.has(r.key)).map(({ question, source, sessions }) => ({ question, source, sessions }));
    const seen = new Set();
    const out = [];
    const push = (x) => { const k = normalizeQuestion(x.question); if (!seen.has(k) && !hidden.has(k) && out.length < count) { seen.add(k); out.push(x); } };
    if (mode === 'MIXED') pinned.forEach(push);
    popular.forEach(push);
    pinned.forEach(push); // AUTO: bù khi chưa đủ dữ liệu (website mới chạy)
    return { mode, items: out };
  }

  /** Trang quản trị: bảng xếp hạng + trạng thái ẩn. */
  async function adminView() {
    const hidden = hiddenSet();
    const ranked = await ranking({ force: true });
    return {
      mode: cfg('POPULAR_QUESTIONS_MODE', 'AUTO'), count: cfg('POPULAR_QUESTIONS_COUNT', 5), days: cfg('POPULAR_QUESTIONS_DAYS', 60),
      minSessions: cfg('POPULAR_QUESTIONS_MIN_SESSIONS', 3),
      items: ranked.map((r) => ({ question: r.question, sessions: r.sessions, source: r.source, hidden: hidden.has(r.key) })),
      hiddenList: cfg('POPULAR_QUESTIONS_HIDDEN', []),
      preview: (await forHome()).items,
    };
  }

  return { forHome, ranking, adminView, invalidate: () => { cache.at = 0; } };
}

module.exports = { createPopularQuestionService, normalizeQuestion, displayQuestion, acceptable };
