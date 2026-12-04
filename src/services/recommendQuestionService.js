'use strict';
/**
 * Câu hỏi trắc nghiệm sở thích (Holland RIASEC) của trang Gợi ý ngành – lưu trong bảng recommend_questions,
 * Phòng Tuyển sinh thêm/sửa/xóa/ẩn. Mỗi câu thuộc một nhóm R, I, A, S, E, C; điểm nhóm = trung bình các câu đang bật.
 * Bản cache RAM làm mới khi có thay đổi (RECOMMEND_QUESTIONS_UPDATED, kể cả từ bản chạy khác).
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const { RIASEC, RIASEC_ITEMS } = require('../constants/recommendQuestionnaire');

const TYPES = Object.keys(RIASEC);

function createRecommendQuestionService({ db, broadcast = () => {} }) {
  let cache = null;

  async function listAll() {
    const { rows } = await db.query('SELECT id, code, type, text, order_no, is_active, updated_at FROM recommend_questions ORDER BY order_no, id');
    return rows;
  }

  /** Câu đang bật theo định dạng bảng hỏi cũ [{id, type, text}] (id = code). Bảng trống/lỗi -> 18 câu gốc. */
  async function activeItems() {
    if (cache) return cache;
    try {
      const rows = (await listAll()).filter((r) => r.is_active);
      cache = rows.length ? rows.map((r) => ({ id: r.code, type: r.type, text: r.text })) : RIASEC_ITEMS;
    } catch { cache = RIASEC_ITEMS; }
    return cache;
  }
  const invalidate = () => { cache = null; };

  function fields(body, { creating }) {
    const out = {};
    if (body?.type !== undefined || creating) {
      if (!TYPES.includes(body?.type)) throw new HttpError(400, 'Nhóm sở thích không hợp lệ');
      out.type = body.type;
    }
    if (body?.text !== undefined || creating) {
      const t = String(body?.text ?? '').trim();
      if (t.length < 5 || t.length > 300) throw new HttpError(400, 'Nội dung câu hỏi từ 5 đến 300 ký tự');
      out.text = t;
    }
    if (body?.orderNo !== undefined && body.orderNo !== '') {
      const n = Number(body.orderNo);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new HttpError(400, 'Thứ tự không hợp lệ');
      out.order_no = n;
    }
    if (body?.isActive !== undefined) out.is_active = Boolean(body.isActive);
    return out;
  }

  async function assertEachTypeActive(c) {
    const { rows } = await c.query('SELECT type, COUNT(*)::int AS n FROM recommend_questions WHERE is_active GROUP BY type');
    const have = new Set(rows.filter((r) => r.n > 0).map((r) => r.type));
    const missing = TYPES.filter((t) => !have.has(t));
    if (missing.length) throw new HttpError(409, `Mỗi nhóm sở thích cần ít nhất 1 câu đang bật (thiếu nhóm: ${missing.map((t) => RIASEC[t]).join(', ')})`);
  }

  const changed = () => { invalidate(); broadcast('RECOMMEND_QUESTIONS_UPDATED', {}); };

  async function create(body, { actor, ip }) {
    const f = fields(body, { creating: true });
    const q = await db.withTransaction(async (c) => {
      const { rows: n } = await c.query('SELECT COALESCE(MAX(order_no), 0) + 1 AS next, COUNT(*)::int AS cnt FROM recommend_questions');
      if (f.order_no === undefined) f.order_no = n[0].next;
      // Mã câu tự sinh: r4, i5… (dùng làm khóa câu trả lời của thí sinh).
      const { rows: codes } = await c.query('SELECT code FROM recommend_questions WHERE code LIKE ?', [`${f.type.toLowerCase()}%`]);
      let i = codes.length + 1;
      const used = new Set(codes.map((r) => r.code));
      while (used.has(`${f.type.toLowerCase()}${i}`)) i += 1;
      const { rows } = await c.query(
        'INSERT INTO recommend_questions (code, type, text, order_no, is_active) VALUES (?, ?, ?, ?, ?) RETURNING *',
        [`${f.type.toLowerCase()}${i}`, f.type, f.text, f.order_no, f.is_active ?? true],
      );
      await auditRepository.insert(c, { actorId: actor.id, action: 'RECOMMEND_QUESTION_CREATE', targetType: 'RECOMMEND', targetId: rows[0].code, payload: { type: f.type, text: f.text }, ip });
      return rows[0];
    });
    changed();
    return q;
  }

  async function update(id, body, { actor, ip }) {
    const f = fields(body, { creating: false });
    const q = await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query('SELECT * FROM recommend_questions WHERE id = ? FOR UPDATE', [id]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy câu hỏi');
      if (!Object.keys(f).length) return cur[0];
      const { rows } = await c.query(`UPDATE recommend_questions SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`, [...Object.values(f), id]);
      await assertEachTypeActive(c);
      const changes = Object.fromEntries(Object.keys(f).filter((k) => String(cur[0][k]) !== String(rows[0][k])).map((k) => [k, { from: cur[0][k], to: rows[0][k] }]));
      await auditRepository.insert(c, { actorId: actor.id, action: 'RECOMMEND_QUESTION_UPDATE', targetType: 'RECOMMEND', targetId: rows[0].code, payload: { changes }, ip });
      return rows[0];
    });
    changed();
    return q;
  }

  async function remove(id, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows } = await c.query('SELECT * FROM recommend_questions WHERE id = ? FOR UPDATE', [id]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy câu hỏi');
      await c.query('DELETE FROM recommend_questions WHERE id = ?', [id]);
      await assertEachTypeActive(c);
      await auditRepository.insert(c, { actorId: actor.id, action: 'RECOMMEND_QUESTION_DELETE', targetType: 'RECOMMEND', targetId: rows[0].code, payload: { type: rows[0].type, text: rows[0].text }, ip });
    });
    changed();
    return { ok: true };
  }

  return { listAll, activeItems, invalidate, create, update, remove, TYPES, labels: RIASEC };
}

module.exports = { createRecommendQuestionService };
