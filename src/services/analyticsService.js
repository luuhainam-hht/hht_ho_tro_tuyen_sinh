'use strict';
/**
 * M5 – Thống kê, phân tích nhu cầu thí sinh. Toàn bộ tính bằng SQL trên chat_messages,
 * handoff_requests, recommendation_sessions, appointments. Mốc ngày/giờ theo Asia/Ho_Chi_Minh.
 */
const ExcelJS = require('exceljs');
const { features, setCosine } = require('../utils/textNormalize');
const { vnToday, addDays } = require('../utils/time');
const { TOPICS } = require('../constants/catalog');
const tokenUsageRepository = require('../repositories/tokenUsageRepository');
const { HttpError } = require('../utils/httpError');

const TZ = "'Asia/Ho_Chi_Minh'";
const CLUSTER_SIMILARITY = 0.45;

/** Gom câu hỏi chưa trả lời được theo độ giống từ khóa (tham lam, đủ dùng cho vài trăm câu). */
function clusterQuestions(questions, threshold = CLUSTER_SIMILARITY) {
  const clusters = [];
  for (const q of questions) {
    const f = features(q.content);
    if (!f.size) continue;
    const hit = clusters.find((c) => setCosine(c.features, f) >= threshold);
    if (hit) { hit.count += 1; if (hit.examples.length < 3) hit.examples.push(q.content); } else clusters.push({ features: f, count: 1, representative: q.content, examples: [q.content] });
  }
  return clusters.sort((a, b) => b.count - a.count).map(({ features: _f, ...c }) => c);
}

const INSIGHT_TTL_MS = 10 * 60 * 1000;
const INSIGHT_SYSTEM = [
  'Bạn là chuyên viên phân tích dữ liệu tư vấn tuyển sinh của một trường cao đẳng công lập tại Hà Nội.',
  'Đọc số liệu JSON (đã ẩn thông tin cá nhân) về hoạt động của trợ lý tư vấn và lịch hẹn nộp hồ sơ, rồi viết nhận định cho ban lãnh đạo và Phòng Tuyển sinh.',
  'QUY TẮC: chỉ dùng số liệu được cung cấp, không bịa số; nêu con số cụ thể khi nhận xét; so sánh với kỳ trước nếu có; ngắn gọn, tiếng Việt, giọng chuyên nghiệp.',
  'Ưu tiên phát hiện: câu hỏi trợ lý chưa trả lời được (cần bổ sung FAQ/tài liệu), ngành và chủ đề được quan tâm, giờ cao điểm cần bố trí người trực, câu hỏi chờ cán bộ quá hạn, tỉ lệ vắng lịch hẹn, giấy tờ hay thiếu.',
  'Trả về JSON đúng cấu trúc: {"summary": "2-3 câu tổng quan", "highlights": ["điểm nổi bật"], "issues": ["vấn đề cần lưu ý"],',
  '"actions": [{"title": "việc nên làm", "detail": "làm thế nào, vì sao", "owner": "Phòng Tuyển sinh | Khoa | Lãnh đạo | Quản trị hệ thống"}],',
  '"faqSuggestions": [{"question": "câu hỏi nên bổ sung vào FAQ", "reason": "vì sao"}]}. Mỗi mảng tối đa 5 mục. Số liệu trống thì nói rõ là chưa đủ dữ liệu.',
].join('\n');

function createAnalyticsService({ db, configService, llm = null, logger = console }) {
  const insightCache = new Map();
  function range({ from, to } = {}) {
    const today = vnToday();
    return { from: from || addDays(today, -29), to: to || today };
  }

  async function summary(opts) {
    const { from, to } = range(opts);
    const p = [from, to];
    const inRange = `(m.created_at AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date`;
    const [totals, sources, latency, ratings, sessions, byDay, byHour, topics, majors, tokens, handoff, recs, appts] = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS questions FROM chat_messages m WHERE m.role = 'USER' AND ${inRange}`, p),
      db.query(`SELECT COALESCE(m.source,'?') AS source, COUNT(*)::int AS n FROM chat_messages m WHERE m.role = 'ASSISTANT' AND ${inRange} GROUP BY 1 ORDER BY 2 DESC`, p),
      db.query(`SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms)::int AS p50,
                       percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms)::int AS p95
                  FROM chat_messages m WHERE m.role = 'ASSISTANT' AND m.latency_ms IS NOT NULL AND ${inRange}`, p),
      db.query(`SELECT COUNT(*) FILTER (WHERE rating = 1)::int AS up, COUNT(*) FILTER (WHERE rating = -1)::int AS down
                  FROM chat_messages m WHERE m.role = 'ASSISTANT' AND ${inRange}`, p),
      db.query(`SELECT channel, COUNT(*)::int AS n FROM chat_sessions s WHERE (s.started_at AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date GROUP BY 1`, p),
      db.query(`SELECT to_char((m.created_at AT TIME ZONE ${TZ})::date, 'YYYY-MM-DD') AS day, s.channel, COUNT(*)::int AS n
                  FROM chat_messages m JOIN chat_sessions s ON s.id = m.session_id
                 WHERE m.role = 'USER' AND ${inRange} GROUP BY 1, 2 ORDER BY 1`, p),
      db.query(`SELECT EXTRACT(ISODOW FROM m.created_at AT TIME ZONE ${TZ})::int AS dow, EXTRACT(HOUR FROM m.created_at AT TIME ZONE ${TZ})::int AS hour, COUNT(*)::int AS n
                  FROM chat_messages m WHERE m.role = 'USER' AND ${inRange} GROUP BY 1, 2`, p),
      db.query(`SELECT t AS topic, COUNT(*)::int AS n FROM chat_messages m, unnest(m.topics) t WHERE m.role = 'USER' AND ${inRange} GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, p),
      db.query(`SELECT mc AS code, mj.name, COUNT(*)::int AS n FROM chat_messages m, unnest(m.major_codes) mc LEFT JOIN majors mj ON mj.code = mc
                 WHERE m.role = 'USER' AND ${inRange} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 15`, p),
      db.query('SELECT to_char(day, \'YYYY-MM-DD\') AS day, tokens_in, tokens_out, requests FROM token_usage_daily WHERE day BETWEEN ?::date AND ?::date ORDER BY day', p),
      db.query(`SELECT COUNT(*) FILTER (WHERE status IN ('NEW','ASSIGNED'))::int AS backlog,
                       COUNT(*) FILTER (WHERE status = 'NEW' AND created_at < now() - interval '24 hours')::int AS overdue,
                       ROUND(AVG(EXTRACT(EPOCH FROM (answered_at - created_at)) / 3600) FILTER (WHERE answered_at IS NOT NULL)::numeric, 1)::float AS avg_response_hours,
                       COUNT(*) FILTER (WHERE (created_at AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date)::int AS created
                  FROM handoff_requests`, p),
      db.query(`SELECT r->>'majorCode' AS code, mj.name, COUNT(*)::int AS n
                  FROM recommendation_sessions rs, jsonb_array_elements(rs.results) WITH ORDINALITY AS x(r, ord)
                  LEFT JOIN majors mj ON mj.code = r->>'majorCode'
                 WHERE x.ord = 1 AND (rs.created_at AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`, p),
      db.query(`SELECT COUNT(*)::int AS total,
                       COUNT(*) FILTER (WHERE a.status IN ('CHECKED_IN','COMPLETED'))::int AS attended,
                       COUNT(*) FILTER (WHERE a.status = 'NO_SHOW')::int AS no_show,
                       COUNT(*) FILTER (WHERE a.status = 'CANCELLED')::int AS cancelled,
                       COUNT(*) FILTER (WHERE (a.checklist_snapshot->>'complete')::boolean)::int AS complete_checklist
                  FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE s.slot_date BETWEEN ?::date AND ?::date`, p),
    ]);
    const srcTotal = sources.rows.reduce((s, r) => s + r.n, 0) || 1;
    return {
      range: { from, to },
      questions: totals.rows[0].questions,
      sessionsByChannel: sessions.rows,
      sourceShare: sources.rows.map((r) => ({ ...r, percent: Math.round((r.n / srcTotal) * 1000) / 10 })),
      latency: latency.rows[0],
      ratings: ratings.rows[0],
      byDay: byDay.rows,
      heatmap: byHour.rows,
      topTopics: topics.rows.map((r) => ({ ...r, label: TOPICS[r.topic] || r.topic })),
      topMajors: majors.rows,
      tokens: tokens.rows,
      dailyTokenBudget: configService.get('DAILY_TOKEN_BUDGET'),
      handoff: handoff.rows[0],
      recommendedMajors: recs.rows,
      appointments: appts.rows[0],
    };
  }

  async function unanswered(opts) {
    const { from, to } = range(opts);
    const { rows } = await db.query(
      `SELECT u.id, u.content, u.created_at FROM chat_messages u
        WHERE u.role = 'USER' AND (u.created_at AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date
          AND (SELECT a.source FROM chat_messages a WHERE a.session_id = u.session_id AND a.id > u.id AND a.role = 'ASSISTANT' ORDER BY a.id LIMIT 1) = 'FALLBACK'
        ORDER BY u.id DESC LIMIT 1000`,
      [from, to],
    );
    return { range: { from, to }, total: rows.length, clusters: clusterQuestions(rows).slice(0, 30) };
  }

  async function missingDocs(opts) {
    const { from, to } = range(opts);
    const { rows } = await db.query(
      `SELECT d->>'code' AS code, d->>'title' AS title, COUNT(*)::int AS n
         FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id, jsonb_array_elements(a.checklist_snapshot->'missingMandatory') d
        WHERE s.slot_date BETWEEN ?::date AND ?::date GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10`,
      [from, to],
    );
    return rows;
  }

  async function exportXlsx(opts) {
    const s = await summary(opts);
    const u = await unanswered(opts);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'HHT Tuyển sinh AI';
    const sheet = (name, columns, rows) => {
      const ws = wb.addWorksheet(name);
      ws.columns = columns.map(([header, key, width = 18]) => ({ header, key, width }));
      ws.getRow(1).font = { bold: true };
      rows.forEach((r) => ws.addRow(r));
      return ws;
    };
    sheet('Tổng quan', [['Chỉ số', 'k', 42], ['Giá trị', 'v', 24]], [
      { k: 'Khoảng thời gian', v: `${s.range.from} → ${s.range.to}` },
      { k: 'Số câu hỏi', v: s.questions },
      ...s.sourceShare.map((x) => ({ k: `Tỉ lệ trả lời ${x.source} (%)`, v: x.percent })),
      { k: 'Độ trễ p50 (ms)', v: s.latency.p50 }, { k: 'Độ trễ p95 (ms)', v: s.latency.p95 },
      { k: 'Đánh giá hữu ích / chưa hữu ích', v: `${s.ratings.up} / ${s.ratings.down}` },
      { k: 'Câu hỏi chuyển cán bộ tồn đọng', v: s.handoff.backlog },
      { k: 'Thời gian phản hồi TB (giờ)', v: s.handoff.avg_response_hours },
      { k: 'Lịch hẹn nộp hồ sơ', v: s.appointments.total }, { k: 'Đến đúng hẹn', v: s.appointments.attended },
      { k: 'Vắng hẹn', v: s.appointments.no_show },
    ]);
    sheet('Theo ngày', [['Ngày', 'day'], ['Kênh', 'channel'], ['Số câu hỏi', 'n']], s.byDay);
    sheet('Chủ đề', [['Chủ đề', 'label', 30], ['Số lượt', 'n']], s.topTopics);
    sheet('Ngành được hỏi', [['Mã', 'code'], ['Ngành', 'name', 50], ['Số lượt', 'n']], s.topMajors);
    sheet('Ngành được gợi ý', [['Mã', 'code'], ['Ngành', 'name', 50], ['Số lần đứng đầu', 'n']], s.recommendedMajors);
    sheet('Chưa trả lời được', [['Câu hỏi đại diện', 'representative', 70], ['Số lượt', 'count']], u.clusters);
    sheet('Token', [['Ngày', 'day'], ['Token vào', 'tokens_in'], ['Token ra', 'tokens_out'], ['Số lượt gọi', 'requests']], s.tokens);
    return wb.xlsx.writeBuffer();
  }

  /**
   * AI phân tích trang Tổng quan: gom số liệu đã tổng hợp (không có dữ liệu cá nhân – câu hỏi đã được che
   * SĐT/email/CCCD khi lưu) gửi cho AI (Groq ưu tiên, Gemini dự phòng), nhận nhận định + việc nên làm.
   * Lưu tạm 10 phút theo khoảng ngày để nhiều cán bộ mở trang không tốn token.
   */
  async function aiInsights(opts = {}, { refresh = false } = {}) {
    const { from, to } = range(opts);
    const key = `${from}|${to}`;
    const hit = insightCache.get(key);
    if (!refresh && hit && Date.now() - hit.at < INSIGHT_TTL_MS) return { ...hit.value, cached: true };
    if (!llm || !llm.available()) {
      throw new HttpError(409, 'Chưa có khóa AI (Groq hoặc Gemini) hoặc AI đang tắt – thêm khóa ở trang Cài đặt AI');
    }
    const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1);
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(days - 1));
    const [s, prev, u, miss] = await Promise.all([
      summary({ from, to }), summary({ from: prevFrom, to: prevTo }), unanswered({ from, to }), missingDocs({ from, to }),
    ]);
    const dayTotals = new Map();
    for (const r of s.byDay) dayTotals.set(r.day, (dayTotals.get(r.day) || 0) + r.n);
    const data = {
      khoangThoiGian: { tu: from, den: to, soNgay: days },
      cauHoi: s.questions, cauHoiKyTruoc: prev.questions,
      kenh: s.sessionsByChannel,
      cachTraLoi: s.sourceShare.map((x) => ({ nguon: x.source, soLuot: x.n, phanTram: x.percent })),
      chuThichNguon: { FAQ: 'câu hỏi thường gặp', RAG: 'tài liệu tuyển sinh', WEB: 'tra Internet', FALLBACK: 'chưa trả lời được', HANDOFF: 'chuyển cán bộ', RULE: 'chào hỏi/ngoài phạm vi', CACHE: 'bộ nhớ đệm' },
      danhGia: s.ratings, doTreMs: s.latency,
      cauHoiTheoNgay: [...dayTotals.entries()].map(([ngay, n]) => ({ ngay, n })),
      gioCaoDiem: [...s.heatmap].sort((a, b) => b.n - a.n).slice(0, 6).map((h) => ({ thu: h.dow === 7 ? 'CN' : `T${h.dow + 1}`, gio: h.hour, n: h.n })),
      chuDe: s.topTopics.slice(0, 8).map((t) => ({ chuDe: t.label, n: t.n })),
      nganhQuanTam: s.topMajors.slice(0, 8).map((m) => ({ nganh: m.name || m.code, n: m.n })),
      nganhDuocGoiY: s.recommendedMajors.slice(0, 5).map((m) => ({ nganh: m.name || m.code, n: m.n })),
      cauHoiChuaTraLoi: { tong: u.total, nhom: u.clusters.slice(0, 10).map((c) => ({ cauHoi: c.representative, soLan: c.count })) },
      cauHoiChoCanBo: s.handoff,
      lichHen: s.appointments, giayToHayThieu: miss.map((d) => ({ giayTo: d.title, n: d.n })),
    };
    const res = await llm.generate({ task: 'ANALYTICS',
      system: INSIGHT_SYSTEM, prompt: `Số liệu:\n${JSON.stringify(data)}`, json: true, maxTokens: 1800, timeoutMs: 60_000, temperature: 0.3,
    });
    try { await tokenUsageRepository.add(db, vnToday(), res.tokensIn || 0, res.tokensOut || 0); } catch (err) { logger.warn('[analytics] không ghi được token:', err.message); }
    let parsed;
    try { parsed = JSON.parse(String(res.text).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { parsed = { summary: String(res.text).slice(0, 2000) }; }
    const list = (x, n = 5) => (Array.isArray(x) ? x.slice(0, n) : []);
    const value = {
      range: { from, to }, generatedAt: new Date().toISOString(), model: res.model, provider: res.provider || null,
      summary: String(parsed.summary || ''),
      highlights: list(parsed.highlights).map(String),
      issues: list(parsed.issues).map(String),
      actions: list(parsed.actions).map((a) => (typeof a === 'string' ? { title: a } : { title: String(a.title || ''), detail: String(a.detail || ''), owner: String(a.owner || '') })),
      faqSuggestions: list(parsed.faqSuggestions).map((f) => (typeof f === 'string' ? { question: f } : { question: String(f.question || ''), reason: String(f.reason || '') })),
    };
    insightCache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Báo cáo lãnh đạo: chỉ số kỳ đang xem so với kỳ liền trước cùng độ dài, phễu tuyển sinh, hồ sơ theo ngành/khoa
   * so với chỉ tiêu, hiệu suất cán bộ tư vấn, tin tức được đọc nhiều.
   */
  async function leaderReport(opts) {
    const { from, to } = range(opts);
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(days - 1));
    const day = (col) => `(${col} AT TIME ZONE ${TZ})::date BETWEEN ?::date AND ?::date`;
    async function kpis(f, t) {
      const p = [f, t];
      const q = (sql) => db.query(sql, p).then((r) => r.rows[0].n).catch(() => 0);
      const [sessions, questions, surveys, consults, booked, attended, noShow, registered] = await Promise.all([
        q(`SELECT COUNT(*)::int AS n FROM chat_sessions WHERE ${day('started_at')}`),
        q(`SELECT COUNT(*)::int AS n FROM chat_messages WHERE role = 'USER' AND ${day('created_at')}`),
        q(`SELECT COUNT(*)::int AS n FROM recommendation_sessions WHERE ${day('created_at')}`),
        q(`SELECT COUNT(*)::int AS n FROM handoff_requests WHERE ${day('created_at')}`),
        q(`SELECT COUNT(*)::int AS n FROM appointments WHERE ${day('created_at')}`),
        q(`SELECT COUNT(*)::int AS n FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE a.status IN ('CHECKED_IN', 'COMPLETED') AND s.slot_date BETWEEN ?::date AND ?::date`),
        q(`SELECT COUNT(*)::int AS n FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE a.status = 'NO_SHOW' AND s.slot_date BETWEEN ?::date AND ?::date`),
        q(`SELECT COUNT(*)::int AS n FROM online_registrations WHERE ${day('created_at')}`),
      ]);
      return { sessions, questions, surveys, consults, booked, attended, noShow, registered };
    }
    const year = configService.get('CURRENT_ADMISSION_YEAR');
    const [cur, prev, byMajor, advisors, handoff, news, daily, channels, sources] = await Promise.all([
      kpis(from, to), kpis(prevFrom, prevTo),
      db.query(`SELECT m.code, m.name, m.faculty,
                       COALESCE(m.quota_limit, (SELECT SUM(COALESCE(p.quota_cs1,0) + COALESCE(p.quota_cs2,0) + COALESCE(p.quota_cs3,0)) FROM major_programs p WHERE p.major_code = m.code), 0)::int AS quota,
                       COUNT(a.id) FILTER (WHERE a.status <> 'CANCELLED')::int AS booked_total,
                       COUNT(a.id) FILTER (WHERE a.status IN ('CHECKED_IN', 'COMPLETED'))::int AS attended_total,
                       COUNT(a.id) FILTER (WHERE ${day('a.created_at')})::int AS booked_period
                  FROM majors m LEFT JOIN appointments a ON a.major_code = m.code
                 WHERE m.is_active AND m.admission_year = ? GROUP BY m.code ORDER BY booked_total DESC, m.name`, [from, to, year]),
      db.query(`SELECT cc.id, cc.full_name, cc.consult_capacity, cc.consult_levels,
                       COUNT(h.id) FILTER (WHERE h.status IN ('NEW', 'ASSIGNED'))::int AS open,
                       COUNT(h.id) FILTER (WHERE ${day('h.created_at')})::int AS received,
                       COUNT(h.id) FILTER (WHERE h.answered_at IS NOT NULL AND ${day('h.answered_at')})::int AS answered,
                       ROUND(AVG(EXTRACT(EPOCH FROM (h.answered_at - h.created_at)) / 3600) FILTER (WHERE h.answered_at IS NOT NULL AND ${day('h.answered_at')})::numeric, 1)::float AS avg_hours
                  FROM contact_cards cc LEFT JOIN handoff_requests h ON h.contact_card_id = cc.id
                 WHERE cc.consult_enabled GROUP BY cc.id ORDER BY cc.order_no, cc.id`, [from, to, from, to, from, to]).catch(() => ({ rows: [] })),
      db.query(`SELECT COUNT(*) FILTER (WHERE status IN ('NEW','ASSIGNED'))::int AS backlog,
                       COUNT(*) FILTER (WHERE status IN ('NEW','ASSIGNED') AND created_at < now() - interval '24 hours')::int AS overdue,
                       COUNT(*) FILTER (WHERE status IN ('NEW','ASSIGNED') AND contact_card_id IS NULL)::int AS unassigned
                  FROM handoff_requests`),
      db.query(`SELECT slug, title, views, published_at FROM news_posts WHERE status = 'PUBLISHED' ORDER BY views DESC, published_at DESC LIMIT 5`).catch(() => ({ rows: [] })),
      db.query(`SELECT to_char(d::date, 'YYYY-MM-DD') AS day,
                       (SELECT COUNT(*)::int FROM appointments a WHERE (a.created_at AT TIME ZONE ${TZ})::date = d::date) AS booked,
                       (SELECT COUNT(*)::int FROM handoff_requests h WHERE (h.created_at AT TIME ZONE ${TZ})::date = d::date) AS consults,
                       (SELECT COUNT(*)::int FROM recommendation_sessions r WHERE (r.created_at AT TIME ZONE ${TZ})::date = d::date) AS surveys
                  FROM generate_series(?::date, ?::date, interval '1 day') d`, [from, to]),
      db.query(`SELECT channel, COUNT(*)::int AS n FROM handoff_requests WHERE ${day('created_at')} GROUP BY 1`, [from, to]).catch(() => ({ rows: [] })),
      // Nguồn thí sinh (Facebook, Google, Zalo…): đếm theo từng loại hành động trong kỳ.
      // Mã QR theo kênh (nguồn 'qr-<mã>') hiện bằng tên kênh Phòng Tuyển sinh đặt.
      db.query(`SELECT g.*, (SELECT 'QR · ' || t.name FROM tracking_links t WHERE 'qr-' || t.code = g.source) AS label
                  FROM (SELECT COALESCE(NULLIF(src, ''), 'direct') AS source,
                       COUNT(*) FILTER (WHERE kind = 'REG')::int AS registrations,
                       COUNT(*) FILTER (WHERE kind = 'APPT')::int AS appointments,
                       COUNT(*) FILTER (WHERE kind = 'HANDOFF')::int AS consults,
                       COUNT(*) FILTER (WHERE kind = 'EVENT')::int AS events,
                       COUNT(*)::int AS total
                  FROM (SELECT source AS src, 'REG' AS kind, created_at FROM online_registrations
                        UNION ALL SELECT source, 'APPT', created_at FROM appointments
                        UNION ALL SELECT source, 'HANDOFF', created_at FROM handoff_requests
                        UNION ALL SELECT source, 'EVENT', created_at FROM event_registrations) x
                 WHERE ${day('created_at')} GROUP BY 1) g ORDER BY total DESC`, [from, to]).catch(() => ({ rows: [] })),
    ]);
    const change = (a, b) => (b ? Math.round(((a - b) / b) * 1000) / 10 : (a ? null : 0));
    const facMap = new Map();
    for (const m of byMajor.rows) {
      const f = facMap.get(m.faculty) || { faculty: m.faculty, quota: 0, booked: 0, attended: 0, majors: 0 };
      f.quota += m.quota; f.booked += m.booked_total; f.attended += m.attended_total; f.majors += 1;
      facMap.set(m.faculty, f);
    }
    return {
      range: { from, to, days }, previous: { from: prevFrom, to: prevTo },
      kpis: Object.fromEntries(Object.keys(cur).map((k) => [k, { value: cur[k], previous: prev[k], change: change(cur[k], prev[k]) }])),
      funnel: [
        { key: 'sessions', label: 'Lượt trò chuyện với trợ lý', n: cur.sessions },
        { key: 'surveys', label: 'Làm khảo sát gợi ý ngành', n: cur.surveys },
        { key: 'consults', label: 'Đăng ký tư vấn / gửi câu hỏi cho cán bộ', n: cur.consults },
        { key: 'registered', label: 'Đăng ký xét tuyển trực tuyến', n: cur.registered },
        { key: 'booked', label: 'Đặt lịch nộp hồ sơ', n: cur.booked },
        { key: 'attended', label: 'Đến nộp hồ sơ', n: cur.attended },
      ],
      majors: byMajor.rows.map((m) => ({ ...m, fill: m.quota ? Math.round((m.booked_total / m.quota) * 1000) / 10 : null })),
      faculties: [...facMap.values()].map((f) => ({ ...f, fill: f.quota ? Math.round((f.booked / f.quota) * 1000) / 10 : null })).sort((a, b) => b.booked - a.booked),
      advisors: advisors.rows.map((a) => ({ id: Number(a.id), name: a.full_name, capacity: a.consult_capacity, levels: a.consult_levels, open: a.open, received: a.received, answered: a.answered, avgHours: a.avg_hours })),
      handoff: handoff.rows[0], topNews: news.rows, daily: daily.rows, consultChannels: channels.rows, sources: sources.rows,
    };
  }

  return { summary, unanswered, missingDocs, exportXlsx, aiInsights, leaderReport };
}

module.exports = { createAnalyticsService, clusterQuestions };
