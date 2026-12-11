'use strict';
/**
 * Danh mục hệ tuyển sinh (Hệ 9+, Sơ cấp, Trung cấp, Cao đẳng, … và hệ Phòng Tuyển sinh tự thêm).
 * Nguồn: bảng admission_levels. Bản trong RAM nằm ở constants/catalog.js (LEVELS, LEVEL_LIST) để mọi
 * mô-đun cũ đọc như hằng số; refresh() nạp lại sau mỗi lần thêm/sửa/xóa và khi bản chạy khác báo LEVELS_UPDATED.
 */
const { HttpError } = require('../utils/httpError');
const { setLevels, LEVEL_LIST } = require('../constants/catalog');
const auditRepository = require('../repositories/auditRepository');

const EDUCATION_CODES = ['THCS', 'THPT', 'HIGHER'];
const CODE_RE = /^[A-Z][A-Z0-9_]{1,29}$/;

const toLevel = (r) => ({
  code: r.code, abbr: r.abbr, shortName: r.short_name, name: r.name, description: r.description || '',
  educationLevels: r.education_levels || [], orderNo: r.order_no, isActive: r.is_active, nextLevels: r.next_levels || [],
  roadmapNote: r.roadmap_note || '', roadmapDuration: r.roadmap_duration || '', universityPath: r.university_path === true,
  roadmapSteps: Array.isArray(r.roadmap_steps) ? r.roadmap_steps : [],
});

/** Mã hệ tự sinh từ tên viết tắt khi cán bộ không nhập: "Liên thông ĐH" -> "LIEN_THONG_DH". */
function codeFromText(s) {
  const base = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'D')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
  return /^[A-Z]/.test(base) ? base : `HE_${base}`.slice(0, 30);
}

function createLevelService({ db, broadcast = () => {}, logger = console }) {
  async function listAll(c = db) {
    const { rows } = await c.query('SELECT * FROM admission_levels ORDER BY order_no, code');
    return rows.map(toLevel);
  }

  /** Nạp danh mục vào RAM. Lỗi (CSDL cũ chưa có bảng) thì giữ danh mục hiện có. */
  async function refresh() {
    try {
      const list = await listAll();
      if (list.length) setLevels(list);
    } catch (err) { logger.warn('[levels] không nạp được danh mục hệ:', err.message); }
    return LEVEL_LIST;
  }

  function fields(body, { creating }) {
    const str = (k, label, max, required = false) => {
      const v = body?.[k];
      if (v === undefined || v === null) { if (required) throw new HttpError(400, `${label} không được để trống`); return undefined; }
      const s = String(v).trim();
      if (required && !s) throw new HttpError(400, `${label} không được để trống`);
      if (s.length > max) throw new HttpError(400, `${label} không dài quá ${max} ký tự`);
      return s;
    };
    const out = {
      abbr: str('abbr', 'Tên viết tắt', 20, creating),
      short_name: str('shortName', 'Tên ngắn', 60, creating),
      name: str('name', 'Tên đầy đủ', 150, creating),
      description: str('description', 'Mô tả', 2000),
    };
    if (body?.educationLevels !== undefined) {
      if (!Array.isArray(body.educationLevels) || !body.educationLevels.every((e) => EDUCATION_CODES.includes(e))) throw new HttpError(400, 'Trình độ đầu vào không hợp lệ');
      if (!body.educationLevels.length) throw new HttpError(400, 'Chọn ít nhất một trình độ đầu vào được học hệ này');
      out.education_levels = [...new Set(body.educationLevels)];
    }
    if (body?.roadmapNote !== undefined) {
      const t = String(body.roadmapNote ?? '').trim();
      if (t.length > 300) throw new HttpError(400, 'Ghi chú trên sơ đồ không quá 300 ký tự');
      out.roadmap_note = t;
    }
    if (body?.roadmapDuration !== undefined) {
      const t = String(body.roadmapDuration ?? '').trim();
      if (t.length > 60) throw new HttpError(400, 'Thời gian hiển thị không quá 60 ký tự');
      out.roadmap_duration = t;
    }
    if (body?.universityPath !== undefined) out.university_path = body.universityPath === true;
    // Mốc trên sơ đồ dòng thời gian (kiểu "Lợi ích học hệ 9+"): [{ years: số năm kể từ lúc vào học, text: việc đạt được }].
    if (body?.roadmapSteps !== undefined) {
      const raw = Array.isArray(body.roadmapSteps) ? body.roadmapSteps : [];
      if (raw.length > 8) throw new HttpError(400, 'Tối đa 8 mốc cho mỗi hệ');
      const steps = raw.map((s, i) => {
        const years = Number(String(s?.years ?? '').replace(',', '.'));
        const text = String(s?.text ?? '').trim();
        if (!Number.isFinite(years) || years <= 0 || years > 10) throw new HttpError(400, `Mốc ${i + 1}: số năm từ 0,25 đến 10`);
        if (!text || text.length > 80) throw new HttpError(400, `Mốc ${i + 1}: ghi việc đạt được (tối đa 80 ký tự)`);
        return { years: Math.round(years * 100) / 100, text };
      }).sort((a, b) => a.years - b.years);
      out.roadmap_steps = JSON.stringify(steps);
    }
    if (body?.nextLevels !== undefined) {
      if (!Array.isArray(body.nextLevels) || body.nextLevels.length > 10 || !body.nextLevels.every((x) => typeof x === 'string' && CODE_RE.test(x))) throw new HttpError(400, 'Hệ học tiếp không hợp lệ');
      out.next_levels = [...new Set(body.nextLevels)];
    }
    if (body?.orderNo !== undefined && body.orderNo !== null && body.orderNo !== '') {
      const n = Number(body.orderNo);
      if (!Number.isInteger(n) || n < 0 || n > 1000) throw new HttpError(400, 'Thứ tự phải là số nguyên 0–1000');
      out.order_no = n;
    }
    if (body?.isActive !== undefined) out.is_active = Boolean(body.isActive);
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
  }

  async function create(body, { actor, ip }) {
    const f = fields(body, { creating: true });
    const code = body?.code ? String(body.code).trim().toUpperCase() : codeFromText(f.abbr || f.short_name);
    if (!CODE_RE.test(code)) throw new HttpError(400, 'Mã hệ chỉ gồm chữ in hoa không dấu, số, gạch dưới (2–30 ký tự, bắt đầu bằng chữ)');
    const level = await db.withTransaction(async (c) => {
      if (f.order_no === undefined) {
        const { rows } = await c.query('SELECT COALESCE(MAX(order_no), 0) + 1 AS n FROM admission_levels');
        f.order_no = rows[0].n;
      }
      const cols = ['code', ...Object.keys(f)];
      const { rows } = await c.query(
        `INSERT INTO admission_levels (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (code) DO NOTHING RETURNING *`,
        [code, ...Object.values(f)],
      );
      if (!rows[0]) throw new HttpError(409, `Mã hệ ${code} đã tồn tại`);
      await auditRepository.insert(c, { actorId: actor.id, action: 'LEVEL_CREATE', targetType: 'LEVEL', targetId: code, payload: { ...f }, ip });
      return toLevel(rows[0]);
    });
    await refresh();
    broadcast('LEVELS_UPDATED', { code });
    broadcast('CATALOG_UPDATED', { type: 'LEVEL', code });
    return level;
  }

  async function update(code, body, { actor, ip }) {
    const f = fields(body, { creating: false });
    if (!Object.keys(f).length) throw new HttpError(400, 'Chưa có thay đổi');
    const level = await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query('SELECT * FROM admission_levels WHERE code = ? FOR UPDATE', [code]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy hệ tuyển sinh');
      const { rows } = await c.query(
        `UPDATE admission_levels SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')} WHERE code = ? RETURNING *`,
        [...Object.values(f), code],
      );
      const before = toLevel(cur[0]);
      const changes = Object.fromEntries(Object.entries(toLevel(rows[0])).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])).map(([k, v]) => [k, { from: before[k], to: v }]));
      await auditRepository.insert(c, { actorId: actor.id, action: 'LEVEL_UPDATE', targetType: 'LEVEL', targetId: code, payload: { changes }, ip });
      return toLevel(rows[0]);
    });
    await refresh();
    broadcast('LEVELS_UPDATED', { code });
    broadcast('CATALOG_UPDATED', { type: 'LEVEL', code });
    return level;
  }

  /** Xóa hệ: chỉ khi không ngành nào còn tuyển hệ này (nếu còn, gợi ý tạm ẩn). */
  async function remove(code, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query('SELECT * FROM admission_levels WHERE code = ? FOR UPDATE', [code]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy hệ tuyển sinh');
      const { rows: used } = await c.query('SELECT COUNT(*)::int AS n FROM major_programs WHERE level = ?', [code]);
      if (used[0].n) throw new HttpError(409, `Còn ${used[0].n} ngành đang tuyển hệ "${cur[0].short_name}". Bỏ hệ này ở các ngành trước, hoặc bấm Sửa và bỏ chọn "Đang tuyển" để tạm ẩn.`);
      const { rows: total } = await c.query('SELECT COUNT(*)::int AS n FROM admission_levels');
      if (total[0].n <= 1) throw new HttpError(409, 'Phải còn ít nhất một hệ tuyển sinh');
      await c.query('UPDATE majors SET levels = array_remove(levels, ?) WHERE ? = ANY(levels)', [code, code]);
      await c.query('DELETE FROM admission_levels WHERE code = ?', [code]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'LEVEL_DELETE', targetType: 'LEVEL', targetId: code, payload: toLevel(cur[0]), ip });
    });
    await refresh();
    broadcast('LEVELS_UPDATED', { code });
    broadcast('CATALOG_UPDATED', { type: 'LEVEL', code });
    return { ok: true };
  }

  /** Số ngành đang tuyển từng hệ (hiện trên trang quản trị). */
  async function usage() {
    const { rows } = await db.query('SELECT level, COUNT(*)::int AS n FROM major_programs GROUP BY level');
    return Object.fromEntries(rows.map((r) => [r.level, r.n]));
  }

  return { listAll, refresh, create, update, remove, usage, EDUCATION_CODES };
}

module.exports = { createLevelService, codeFromText };
