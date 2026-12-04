'use strict';
/**
 * Kinh phí nhập học: học phí, khoản thu khác (đồng phục, BHYT…), thu hộ – chi hộ, học bổng đầu vào, miễn giảm theo diện.
 *   major_code NULL = áp dụng chung mọi ngành; level NULL = mọi hệ.
 *   in_tuition = khoản nằm TRONG học phí ("học phí 10 triệu, trong đó 300.000 đ đồng phục") -> không cộng thêm vào tổng.
 * summary() dựng bảng cho trang ngành: tổng phải nộp khi nhập học + danh sách khoản được giảm kèm điều kiện.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');

const KINDS = {
  TUITION: 'Học phí', FEE: 'Khoản thu khác', COLLECT: 'Thu hộ – chi hộ', SCHOLARSHIP: 'Học bổng đầu vào', DISCOUNT: 'Miễn giảm theo diện',
};
const PAYABLE = ['TUITION', 'FEE', 'COLLECT'];
const REDUCTION = ['SCHOLARSHIP', 'DISCOUNT'];
const COLS = 'id, major_code, level, kind, title, amount, amount_text, condition, in_tuition, note, order_no, is_active, admission_year, updated_at';

function summarize(items) {
  const payable = items.filter((i) => PAYABLE.includes(i.kind));
  const total = payable.filter((i) => !i.in_tuition).reduce((s, i) => s + Number(i.amount || 0), 0);
  const reductions = items.filter((i) => REDUCTION.includes(i.kind));
  return {
    items, total, payable, reductions,
    // Ví dụ thí sinh đạt mọi học bổng/miễn giảm có số tiền cụ thể (để hình dung, không cộng dồn điều kiện loại trừ nhau).
    bestCase: reductions.length ? Math.max(0, total - reductions.reduce((s, i) => s + Number(i.amount || 0), 0)) : null,
  };
}

function createFeeService({ db, configService, broadcast = () => {} }) {
  const year = () => configService.get('CURRENT_ADMISSION_YEAR');

  async function list({ majorCode, includeInactive = false, all = false } = {}, c = db) {
    const { rows } = await c.query(
      `SELECT ${COLS} FROM enrollment_fee_items
        WHERE admission_year = ? AND (? OR is_active)
          AND (? OR major_code IS NULL OR major_code = ?)
        ORDER BY major_code NULLS FIRST, CASE kind WHEN 'TUITION' THEN 0 WHEN 'FEE' THEN 1 WHEN 'COLLECT' THEN 2 WHEN 'SCHOLARSHIP' THEN 3 ELSE 4 END, order_no, id`,
      [year(), includeInactive, all, majorCode ?? null],
    );
    return rows.map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount) }));
  }

  /** Trang ngành: khoản chung + khoản riêng của ngành; khoản riêng cùng tên ghi đè khoản chung. */
  async function forMajor(code) {
    const rows = await list({ majorCode: code });
    const own = rows.filter((r) => r.major_code === code);
    const ownKeys = new Set(own.map((r) => `${r.kind}|${r.title.toLowerCase()}`));
    const order = ['TUITION', 'FEE', 'COLLECT', 'SCHOLARSHIP', 'DISCOUNT'];
    const merged = [...rows.filter((r) => !r.major_code && !ownKeys.has(`${r.kind}|${r.title.toLowerCase()}`)), ...own]
      .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.order_no - b.order_no || Number(a.id) - Number(b.id));
    return summarize(merged);
  }

  async function common() { return summarize((await list({})).filter((r) => !r.major_code)); }

  function fields(body, { creating }) {
    const out = {};
    const s = (k, label, max, req = false) => {
      if (body?.[k] === undefined) { if (req) throw new HttpError(400, `${label} không được để trống`); return; }
      const v = body[k] === null ? '' : String(body[k]).trim();
      if (req && !v) throw new HttpError(400, `${label} không được để trống`);
      if (v.length > max) throw new HttpError(400, `${label} không dài quá ${max} ký tự`);
      out[k] = v || null;
    };
    if (body?.kind !== undefined || creating) {
      if (!KINDS[body?.kind]) throw new HttpError(400, 'Loại khoản không hợp lệ');
      out.kind = body.kind;
    }
    s('title', 'Tên khoản', 200, creating);
    s('amountText', 'Mức (bằng chữ)', 100);
    s('condition', 'Điều kiện áp dụng', 500);
    s('note', 'Ghi chú', 500);
    if (body?.amount !== undefined) {
      if (body.amount === null || body.amount === '') out.amount = null;
      else {
        const n = Number(body.amount);
        if (!Number.isInteger(n) || n < 0 || n > 10_000_000_000) throw new HttpError(400, 'Số tiền phải là số nguyên không âm (đồng)');
        out.amount = n;
      }
    }
    if (body?.majorCode !== undefined) out.majorCode = body.majorCode ? String(body.majorCode) : null;
    if (body?.level !== undefined) out.level = body.level ? String(body.level) : null;
    if (body?.inTuition !== undefined) out.inTuition = Boolean(body.inTuition);
    if (body?.isActive !== undefined) out.isActive = Boolean(body.isActive);
    if (body?.orderNo !== undefined && body.orderNo !== '') {
      const n = Number(body.orderNo);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new HttpError(400, 'Thứ tự không hợp lệ');
      out.orderNo = n;
    }
    if (creating && out.amount == null && !out.amountText && !REDUCTION.includes(out.kind)) throw new HttpError(400, 'Nhập số tiền hoặc mức bằng chữ');
    if (out.inTuition && out.kind && !['FEE', 'COLLECT'].includes(out.kind)) throw new HttpError(400, '"Đã gồm trong học phí" chỉ dùng cho khoản thu khác hoặc thu hộ – chi hộ');
    const map = { title: 'title', amountText: 'amount_text', condition: 'condition', note: 'note', amount: 'amount', kind: 'kind', majorCode: 'major_code', level: 'level', inTuition: 'in_tuition', isActive: 'is_active', orderNo: 'order_no' };
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [map[k], v]));
  }

  async function assertRefs(c, f, scopeMajors) {
    if (f.major_code) {
      const { rows } = await c.query('SELECT faculty FROM majors WHERE code = ?', [f.major_code]);
      if (!rows[0]) throw new HttpError(400, 'Ngành áp dụng không tồn tại');
    }
    if (f.level) {
      const { rows } = await c.query('SELECT 1 FROM admission_levels WHERE code = ?', [f.level]);
      if (!rows[0]) throw new HttpError(400, 'Hệ áp dụng không tồn tại');
    }
    if (scopeMajors && (!f.major_code || !scopeMajors.has(f.major_code))) throw new HttpError(403, 'Cán bộ Khoa chỉ thêm/sửa kinh phí của ngành thuộc khoa mình');
  }

  async function create(body, { actor, ip, scopeMajors = null }) {
    const f = fields(body, { creating: true });
    const item = await db.withTransaction(async (c) => {
      await assertRefs(c, f, scopeMajors);
      const cols = [...Object.keys(f), 'admission_year'];
      const { rows } = await c.query(`INSERT INTO enrollment_fee_items (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING ${COLS}`, [...Object.values(f), year()]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'FEE_CREATE', targetType: 'FEE', targetId: rows[0].id, payload: { ...f }, ip });
      return rows[0];
    });
    broadcast('CATALOG_UPDATED', { type: 'FEE' });
    return item;
  }

  async function update(id, body, { actor, ip, scopeMajors = null }) {
    const f = fields(body, { creating: false });
    const item = await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query(`SELECT ${COLS} FROM enrollment_fee_items WHERE id = ? FOR UPDATE`, [id]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy khoản kinh phí');
      if (scopeMajors && !scopeMajors.has(cur[0].major_code)) throw new HttpError(403, 'Cán bộ Khoa chỉ sửa kinh phí của ngành thuộc khoa mình');
      await assertRefs(c, { major_code: f.major_code !== undefined ? f.major_code : cur[0].major_code, level: f.level }, scopeMajors);
      if (!Object.keys(f).length) return cur[0];
      const { rows } = await c.query(`UPDATE enrollment_fee_items SET ${Object.keys(f).map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING ${COLS}`, [...Object.values(f), id]);
      const changes = Object.fromEntries(Object.keys(f).filter((k) => String(cur[0][k]) !== String(rows[0][k])).map((k) => [k, { from: cur[0][k], to: rows[0][k] }]));
      await auditRepository.insert(c, { actorId: actor.id, action: 'FEE_UPDATE', targetType: 'FEE', targetId: id, payload: { title: rows[0].title, changes }, ip });
      return rows[0];
    });
    broadcast('CATALOG_UPDATED', { type: 'FEE' });
    return item;
  }

  async function remove(id, { actor, ip, scopeMajors = null }) {
    await db.withTransaction(async (c) => {
      const { rows } = await c.query(`SELECT ${COLS} FROM enrollment_fee_items WHERE id = ? FOR UPDATE`, [id]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy khoản kinh phí');
      if (scopeMajors && !scopeMajors.has(rows[0].major_code)) throw new HttpError(403, 'Cán bộ Khoa chỉ xóa kinh phí của ngành thuộc khoa mình');
      await c.query('DELETE FROM enrollment_fee_items WHERE id = ?', [id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'FEE_DELETE', targetType: 'FEE', targetId: id, payload: rows[0], ip });
    });
    broadcast('CATALOG_UPDATED', { type: 'FEE' });
    return { ok: true };
  }

  return { list, forMajor, common, create, update, remove, KINDS };
}

module.exports = { createFeeService, summarize, KINDS };
