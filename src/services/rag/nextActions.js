'use strict';
/**
 * Thẻ "bước tiếp theo" dưới câu trả lời của trợ lý (tối đa 3): biến câu hỏi thành hành động
 *   - hỏi về một ngành          -> Đăng ký xét tuyển ngành đó;
 *   - hỏi 2–3 ngành             -> So sánh các ngành này;
 *   - hỏi học phí / chi phí     -> Ước tính chi phí học;
 *   - hỏi hồ sơ / lịch nộp      -> Đặt lịch nộp hồ sơ;
 *   - hỏi về trường, ngành, tham quan, ngày hội -> Đăng ký Ngày hội sắp tới (nếu đang nhận đăng ký);
 *   - chưa biết chọn ngành gì   -> Làm khảo sát gợi ý ngành.
 * Chỉ dựa trên dữ liệu thật (ngành đang tuyển, sự kiện đang mở); không có thì không hiện.
 */
const { normalizeVi } = require('../../utils/textNormalize');

const CACHE_MS = 60_000;
const MAX = 3;
const NO_ACTION_INTENTS = new Set(['SECURITY', 'HO_TRO', 'OUT_OF_SCOPE', 'GREETING', 'THANKS', 'ERROR', 'GENERAL']);
const vnDate = (d) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}`;
};

function createNextActions({ db, configService, logger = console }) {
  let cache = { at: 0, majors: new Map(), event: null };

  async function load() {
    if (Date.now() - cache.at < CACHE_MS) return cache;
    const year = configService.getOr('CURRENT_ADMISSION_YEAR', null);
    const [{ rows: majors }, { rows: events }] = await Promise.all([
      db.query(`SELECT code, name FROM majors WHERE is_active${year ? ' AND admission_year = ?' : ''}`, year ? [year] : []),
      db.query(`SELECT e.id, e.title, e.starts_at, e.capacity,
                       COALESCE((SELECT SUM(r.guests) FROM event_registrations r WHERE r.event_id = e.id AND r.status <> 'CANCELLED'), 0)::int AS taken
                  FROM admission_events e
                 WHERE e.status = 'PUBLISHED' AND e.starts_at > now() AND e.starts_at < now() + interval '45 days'
                 ORDER BY e.starts_at LIMIT 3`).catch(() => ({ rows: [] })),
    ]);
    cache = {
      at: Date.now(),
      majors: new Map(majors.map((m) => [m.code, m.name])),
      event: events.find((e) => !e.capacity || e.taken < e.capacity) || null,
    };
    return cache;
  }

  /**
   * reply: kết quả compose() (source, intent, topics, majorCodes). Trả [{ kind, label, url }].
   */
  async function suggest({ question, reply, majorContext = null }) {
    try {
      if (!reply || ['RULE', 'HANDOFF'].includes(reply.source) || NO_ACTION_INTENTS.has(reply.intent)) return [];
      const d = await load();
      const q = normalizeVi(question);
      const topics = new Set([reply.intent, ...(reply.topics || [])].filter(Boolean));
      const codes = [...new Set([...(reply.majorCodes || []), ...(majorContext?.code && !(reply.majorCodes || []).length ? [majorContext.code] : [])])]
        .filter((c) => d.majors.has(c)).slice(0, 3);
      const out = [];
      const add = (a) => { if (out.length < MAX && !out.some((x) => x.kind === a.kind)) out.push(a); };

      if (codes.length === 1) {
        add({ kind: 'REGISTER', label: `Đăng ký xét tuyển ngành ${d.majors.get(codes[0])}`, url: `/dang-ky-xet-tuyen.html?major=${encodeURIComponent(codes[0])}` });
      }
      const aboutEvent = /\b(ngay hoi|su kien|tham quan|open day|den truong|xem truong|co so vat chat|xuong thuc hanh)\b/.test(q);
      if (d.event && (aboutEvent || topics.has('GIOI_THIEU') || (topics.has('NGANH') && out.length) || topics.has('KTX'))) {
        add({ kind: 'EVENT', label: `Đăng ký ${d.event.title.length > 42 ? 'Ngày hội tư vấn' : d.event.title} (${vnDate(d.event.starts_at)})`, url: `/su-kien.html#su-kien-${d.event.id}` });
      }
      if (codes.length >= 2) add({ kind: 'COMPARE', label: 'So sánh các ngành này', url: `/so-sanh-nganh.html?nganh=${codes.map(encodeURIComponent).join(',')}` });
      if (topics.has('HOC_PHI') || /\b(hoc phi|chi phi|bao nhieu tien|ton bao nhieu|kinh phi)\b/.test(q)) {
        add({ kind: 'COST', label: 'Ước tính chi phí học', url: `/so-sanh-nganh.html${codes.length ? `?nganh=${codes.map(encodeURIComponent).join(',')}` : ''}#cost` });
      }
      if (topics.has('HO_SO') || topics.has('LICH') || /\b(nop ho so|ho so gom|giay to|dat lich|khi nao nop)\b/.test(q)) {
        add({ kind: 'BOOK', label: 'Đặt lịch nộp hồ sơ', url: `/dat-lich.html${codes.length === 1 ? `?major=${encodeURIComponent(codes[0])}` : ''}` });
      }
      if (!codes.length && /\b(nganh nao|hoc nganh gi|chon nganh|phu hop|nen hoc gi|hop voi)\b/.test(q)) {
        add({ kind: 'SURVEY', label: 'Làm khảo sát gợi ý ngành (2 phút)', url: '/goi-y-nganh.html' });
      }
      if (!out.length && codes.length === 0 && topics.has('TUYEN_SINH')) add({ kind: 'REGISTER', label: 'Đăng ký xét tuyển trực tuyến', url: '/dang-ky-xet-tuyen.html' });
      return out;
    } catch (err) {
      logger.warn?.('[next-actions] bỏ qua:', err.message);
      return [];
    }
  }

  return { suggest, invalidate: () => { cache.at = 0; } };
}

module.exports = { createNextActions };
