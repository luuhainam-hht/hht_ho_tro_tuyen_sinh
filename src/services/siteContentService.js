'use strict';
/**
 * Nội dung chữ của các trang công khai + bảng câu hỏi khảo sát gợi ý ngành (bảng site_contents).
 * Bản trong RAM (đọc đồng bộ khi trả /api/meta); sửa ở bản chạy nào cũng phát SITE_CONTENT_UPDATED để bản khác nạp lại.
 * Ô để trống = xóa dòng = dùng chữ mặc định (constants/siteContentDefaults.js).
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const { SITE_CONTENT_DEFAULTS, PAGES, SURVEY_KEY, BY_KEY } = require('../constants/siteContentDefaults');
const { SURVEY_DEFAULT } = require('../constants/surveyDefaults');

const MAX_TEXT = 3000;
const clone = (x) => JSON.parse(JSON.stringify(x));

/**
 * Ghép bảng hỏi đã sửa vào khung mặc định: giữ đúng câu hỏi/mã lựa chọn hệ thống (để chấm điểm), chỉ nhận chữ,
 * gợi ý, ẩn/hiện; riêng consultTopics được thêm lựa chọn mới.
 */
function mergeSurvey(saved) {
  const out = clone(SURVEY_DEFAULT);
  if (!saved || typeof saved !== 'object') return out;
  for (const tier of ['tier1', 'tier2']) {
    const s = saved[tier];
    if (!s || typeof s !== 'object') continue;
    if (typeof s.title === 'string' && s.title.trim()) out[tier].title = s.title.trim().slice(0, 150);
    if (typeof s.intro === 'string') out[tier].intro = s.intro.trim().slice(0, 500);
    for (const q of out[tier].questions) {
      const sq = (s.questions || []).find((x) => x && x.id === q.id);
      if (!sq) continue;
      if (typeof sq.text === 'string' && sq.text.trim()) q.text = sq.text.trim().slice(0, 300);
      if (typeof sq.hint === 'string') q.hint = sq.hint.trim().slice(0, 400);
      if (q.id !== 'education' && typeof sq.hidden === 'boolean') q.hidden = sq.hidden;
      const savedOpts = Array.isArray(sq.options) ? sq.options.filter((x) => x && typeof x.value === 'string') : [];
      if (q.dynamic) {
        // Lựa chọn tự động (khoa / hệ): chỉ lưu nhãn thay thế và ẩn/hiện theo value.
        // Bảng đã lưu giữ nhãn thay thế ở `overrides`; trình sửa gửi lên dạng `options` – nhận cả hai.
        const prev = sq.overrides && typeof sq.overrides === 'object' && !Array.isArray(sq.overrides)
          ? Object.entries(sq.overrides).filter(([k, x]) => typeof k === 'string' && x && typeof x === 'object').map(([value, x]) => ({ value, label: x.label, active: x.active }))
          : [];
        q.overrides = Object.fromEntries([...prev, ...savedOpts].slice(0, 60).map((x) => [x.value.slice(0, 120), {
          label: typeof x.label === 'string' ? x.label.trim().slice(0, 150) : '', active: x.active !== false,
        }]));
        continue;
      }
      for (const opt of q.options) {
        const so = savedOpts.find((x) => x.value === opt.value);
        if (!so) continue;
        if (typeof so.label === 'string' && so.label.trim()) opt.label = so.label.trim().slice(0, 150);
        if (q.id !== 'education') opt.active = so.active !== false;
      }
      if (q.id === 'consultTopics') {
        for (const so of savedOpts) {
          if (q.options.some((x) => x.value === so.value)) continue;
          if (!/^C_[A-Z0-9_]{1,30}$/.test(so.value) || typeof so.label !== 'string' || !so.label.trim()) continue;
          q.options.push({ value: so.value, label: so.label.trim().slice(0, 150), active: so.active !== false, question: typeof so.question === 'string' ? so.question.trim().slice(0, 300) : '' });
        }
        // Câu hỏi gửi trợ lý cho lựa chọn hệ thống cũng sửa được.
        for (const opt of q.options) {
          const so = savedOpts.find((x) => x.value === opt.value);
          if (so && typeof so.question === 'string' && so.question.trim()) opt.question = so.question.trim().slice(0, 300);
        }
      }
    }
  }
  return out;
}

function createSiteContentService({ db, broadcast = () => {}, logger = console }) {
  let cache = new Map(); // key -> value đã lưu

  async function refresh() {
    try {
      const { rows } = await db.query('SELECT key, value FROM site_contents');
      cache = new Map(rows.map((r) => [r.key, r.value]));
    } catch (err) { logger.warn('[siteContent] chưa nạp được nội dung trang:', err.message); }
  }

  /** { key: chữ đang dùng } cho mọi khóa công khai (mặc định nếu chưa sửa). */
  function publicMap() {
    const out = {};
    for (const d of SITE_CONTENT_DEFAULTS) out[d.key] = cache.has(d.key) ? cache.get(d.key) : d.value;
    return out;
  }

  /** Danh sách cho trang quản trị: kèm mặc định để hiện chữ gợi ý và nút "dùng mặc định". */
  function adminList() {
    return {
      pages: PAGES,
      items: SITE_CONTENT_DEFAULTS.map((d) => ({ ...d, defaultValue: d.value, value: cache.has(d.key) ? cache.get(d.key) : '', customized: cache.has(d.key) })),
    };
  }

  async function save(entries, { actor, ip }) {
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new HttpError(400, 'Dữ liệu không hợp lệ');
    const keys = Object.keys(entries);
    if (!keys.length) throw new HttpError(400, 'Chưa có thay đổi');
    if (keys.length > 200) throw new HttpError(400, 'Quá nhiều mục trong một lần lưu');
    const changes = {};
    await db.withTransaction(async (c) => {
      for (const key of keys) {
        const def = BY_KEY.get(key);
        if (!def) throw new HttpError(400, `Không có mục nội dung "${key}"`);
        const raw = entries[key];
        const value = raw === null || raw === undefined ? '' : String(raw).replace(/\r\n/g, '\n').trim();
        if (value.length > MAX_TEXT) throw new HttpError(400, `"${def.label}" dài quá ${MAX_TEXT} ký tự`);
        if (def.type === 'cards' && value) {
          for (const line of value.split('\n').filter((l) => l.trim())) {
            const parts = line.split('|').map((x) => x.trim());
            if (parts.length < 2 || !parts[0]) throw new HttpError(400, `"${def.label}": mỗi dòng dạng "Tiêu đề | Mô tả | Đường dẫn"`);
            if (parts[2] && !/^(\/[^\s]*|https?:\/\/[^\s]+)$/.test(parts[2])) throw new HttpError(400, `"${def.label}": đường dẫn phải bắt đầu bằng / hoặc https://`);
          }
        }
        const before = cache.has(key) ? cache.get(key) : null;
        if (!value || value === def.value) await c.query('DELETE FROM site_contents WHERE key = ?', [key]);
        else {
          await c.query(
            `INSERT INTO site_contents (key, value, updated_by, updated_at) VALUES (?, ?, ?, now())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [key, value, actor.id],
          );
        }
        changes[key] = { from: before, to: value && value !== def.value ? value : null };
      }
      await auditRepository.insert(c, { actorId: actor.id, action: 'SITE_CONTENT_UPDATE', targetType: 'SITE_CONTENT', targetId: keys.length === 1 ? keys[0] : `${keys.length} mục`, payload: { changes }, ip });
    });
    await refresh();
    broadcast('SITE_CONTENT_UPDATED', { keys });
    return publicMap();
  }

  // ---------- Bảng câu hỏi khảo sát gợi ý ngành ----------
  function survey() {
    let saved = null;
    try { saved = cache.has(SURVEY_KEY) ? JSON.parse(cache.get(SURVEY_KEY)) : null; } catch { saved = null; }
    return mergeSurvey(saved);
  }

  async function saveSurvey(input, { actor, ip }) {
    if (!input || typeof input !== 'object') throw new HttpError(400, 'Bảng câu hỏi không hợp lệ');
    const merged = mergeSurvey(input); // lọc bỏ mọi thứ ngoài khung cho phép
    const json = JSON.stringify(merged);
    if (json.length > 20000) throw new HttpError(400, 'Bảng câu hỏi quá dài');
    await db.withTransaction(async (c) => {
      await c.query(
        `INSERT INTO site_contents (key, value, updated_by, updated_at) VALUES (?, ?, ?, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [SURVEY_KEY, json, actor.id],
      );
      await auditRepository.insert(c, { actorId: actor.id, action: 'SURVEY_UPDATE', targetType: 'RECOMMEND', targetId: SURVEY_KEY, ip });
    });
    await refresh();
    broadcast('SITE_CONTENT_UPDATED', { keys: [SURVEY_KEY] });
    return survey();
  }

  async function resetSurvey({ actor, ip }) {
    await db.withTransaction(async (c) => {
      await c.query('DELETE FROM site_contents WHERE key = ?', [SURVEY_KEY]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'SURVEY_RESET', targetType: 'RECOMMEND', targetId: SURVEY_KEY, ip });
    });
    await refresh();
    broadcast('SITE_CONTENT_UPDATED', { keys: [SURVEY_KEY] });
    return survey();
  }

  return { refresh, publicMap, adminList, save, survey, saveSurvey, resetSurvey };
}

module.exports = { createSiteContentService, mergeSurvey };
