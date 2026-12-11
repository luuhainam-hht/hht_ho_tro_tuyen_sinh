'use strict';
const { ROLE_LABEL_VI } = require('../constants/roles');

/** Vai trò được gắn vào thẻ liên hệ (người làm tuyển sinh). */
const LINKABLE_ROLES = ['ADVISOR', 'ADMISSION_OFFICE'];
/**
 * Thẻ cán bộ tư vấn trên trang Liên hệ: tên, chức danh, số gọi/Zalo, email, giới thiệu ngắn, ảnh chân dung.
 *
 *  - Phòng Tuyển sinh / Quản trị (CONTACT_CARD_MANAGE): thêm, sửa, ẩn/hiện, sắp xếp, xóa mọi thẻ; gắn thẻ với tài khoản.
 *  - Cán bộ được gắn thẻ (CONTACT_CARD_SELF): tự sửa nội dung + ảnh thẻ của mình (không tự ẩn/hiện, không đổi thứ tự).
 *
 * Ảnh: trình duyệt cắt vuông + thu nhỏ trước khi gửi (data URL), máy chủ chỉ nhận JPEG/PNG/WebP thật
 * (kiểm tra chữ ký tệp, không tin phần khai báo) ≤ 512 KB và lưu BYTEA trong CSDL.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');

const MAX_PHOTO_BYTES = 512 * 1024;
const MIN_PHOTO_BYTES = 100;
const DATA_URL = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/;

/** Nhận dạng định dạng theo chữ ký tệp (magic bytes). */
function sniffImage(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

function decodePhoto(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl) throw new HttpError(400, 'Thiếu ảnh');
  const m = DATA_URL.exec(dataUrl);
  if (!m) throw new HttpError(400, 'Ảnh phải gửi dạng data:image/...;base64');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'Ảnh quá lớn (tối đa 512 KB sau khi thu nhỏ)');
  if (buf.length < MIN_PHOTO_BYTES) throw new HttpError(400, 'Tệp ảnh không hợp lệ');
  const mime = sniffImage(buf);
  if (!mime) throw new HttpError(400, 'Chỉ nhận ảnh JPG, PNG hoặc WebP');
  return { mime, data: buf };
}

/** 0986043356 -> "0986 043 356" */
const phoneDisplay = (p) => (p && /^0\d{9}$/.test(p) ? `${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : p || null);
const versionOf = (row) => (row.photo_version ? new Date(row.photo_version).getTime() : null);

function toPublic(row) {
  const v = versionOf(row);
  return {
    id: Number(row.id), fullName: row.full_name, position: row.position, intro: row.intro || '',
    phone: row.phone, phoneDisplay: phoneDisplay(row.phone), zaloPhone: row.zalo_phone || row.phone, email: row.email,
    photoUrl: v ? `/api/handbook/contact-cards/${row.id}/photo?v=${v}` : null,
  };
}
function toAdmin(row) {
  const v = versionOf(row);
  return {
    ...toPublic(row), zaloPhone: row.zalo_phone, isVisible: row.is_visible, orderNo: row.order_no,
    staffId: row.staff_id ? Number(row.staff_id) : null, staffName: row.staff_name || null, staffUsername: row.staff_username || null,
    hasPhoto: Boolean(v), photoUrl: v ? `/api/admin/contact-cards/${row.id}/photo?v=${v}` : null,
    publicPhotoUrl: v ? `/api/handbook/contact-cards/${row.id}/photo?v=${v}` : null, updatedAt: row.updated_at,
  };
}

const COLUMNS = { fullName: 'full_name', position: 'position', phone: 'phone', zaloPhone: 'zalo_phone', email: 'email', intro: 'intro', isVisible: 'is_visible', orderNo: 'order_no', staffId: 'staff_id' };
const SELF_FIELDS = ['fullName', 'position', 'phone', 'zaloPhone', 'email', 'intro'];
const SELECT = `SELECT cc.*, s.full_name AS staff_name, s.username AS staff_username
                  FROM contact_cards cc LEFT JOIN staff s ON s.id = cc.staff_id`;

function createContactCardService({ db, broadcast = () => {} }) {
  const changed = (action, id) => broadcast('CATALOG_UPDATED', { type: 'CONTACT_CARD', action, id });

  async function listPublic() {
    const { rows } = await db.query('SELECT * FROM contact_cards WHERE is_visible ORDER BY order_no, id');
    return rows.map(toPublic);
  }
  async function listAll() {
    const [{ rows }, { rows: staff }] = await Promise.all([
      db.query(`${SELECT} ORDER BY cc.order_no, cc.id`),
      // Chỉ tài khoản làm tuyển sinh (Phòng Tuyển sinh, Cán bộ tư vấn) – cộng tài khoản đang gắn sẵn với một thẻ để không mất liên kết cũ.
      db.query(`SELECT s.id, s.full_name, s.username, s.role, cc.id AS card_id, cc.full_name AS card_name
                  FROM staff s LEFT JOIN contact_cards cc ON cc.staff_id = s.id
                 WHERE s.is_active AND (s.role = ANY(?::text[]) OR cc.id IS NOT NULL)
                 ORDER BY CASE s.role WHEN 'ADVISOR' THEN 0 WHEN 'ADMISSION_OFFICE' THEN 1 ELSE 2 END, s.full_name`, [LINKABLE_ROLES]),
    ]);
    return {
      cards: rows.map(toAdmin),
      staff: staff.map((s) => ({ id: Number(s.id), fullName: s.full_name, username: s.username, role: s.role, roleLabel: ROLE_LABEL_VI[s.role] || s.role,
        cardId: s.card_id ? Number(s.card_id) : null, cardName: s.card_name || null })),
    };
  }
  async function findRow(c, id, { lock = false } = {}) {
    const { rows } = await c.query(`${SELECT} WHERE cc.id = ?${lock ? ' FOR UPDATE OF cc' : ''}`, [id]);
    return rows[0] || null;
  }
  async function get(id) {
    const row = await findRow(db, id);
    if (!row) throw new HttpError(404, 'Không tìm thấy thẻ liên hệ');
    return toAdmin(row);
  }
  async function findByStaff(staffId) {
    const { rows } = await db.query(`${SELECT} WHERE cc.staff_id = ?`, [staffId]);
    return rows[0] ? toAdmin(rows[0]) : null;
  }
  async function cardIdOfStaff(staffId) {
    const { rows } = await db.query('SELECT id FROM contact_cards WHERE staff_id = ?', [staffId]);
    if (!rows[0]) throw new HttpError(404, 'Tài khoản của bạn chưa được gắn với thẻ liên hệ nào. Nhờ Phòng Tuyển sinh gắn ở tab "Đội ngũ tư vấn".');
    return Number(rows[0].id);
  }

  async function assertStaffLinkable(c, staffId, exceptCardId = null) {
    if (staffId === null || staffId === undefined) return;
    const { rows } = await c.query('SELECT id, role FROM staff WHERE id = ? AND is_active', [staffId]);
    if (!rows[0]) throw new HttpError(400, 'Tài khoản cán bộ không tồn tại hoặc đã khóa');
    if (!LINKABLE_ROLES.includes(rows[0].role)) {
      const { rows: same } = exceptCardId ? await c.query('SELECT 1 FROM contact_cards WHERE id = ? AND staff_id = ?', [exceptCardId, staffId]) : { rows: [] };
      if (!same[0]) throw new HttpError(400, 'Chỉ gắn tài khoản Phòng Tuyển sinh hoặc Cán bộ tư vấn vào thẻ liên hệ');
    }
    const { rows: taken } = await c.query('SELECT full_name FROM contact_cards WHERE staff_id = ? AND (?::bigint IS NULL OR id <> ?)', [staffId, exceptCardId, exceptCardId]);
    if (taken[0]) throw new HttpError(409, `Tài khoản này đã gắn với thẻ "${taken[0].full_name}"`);
  }

  async function create(fields, { actor, ip }) {
    if (!fields.fullName) throw new HttpError(400, 'Thiếu thông tin: Họ tên hiển thị');
    const card = await db.withTransaction(async (c) => {
      await assertStaffLinkable(c, fields.staffId);
      const { rows: [{ next }] } = await c.query('SELECT COALESCE(max(order_no), 0) + 1 AS next FROM contact_cards');
      const data = { orderNo: Number(next), ...fields };
      const keys = Object.keys(data).filter((k) => COLUMNS[k] && data[k] !== undefined);
      const { rows } = await c.query(
        `INSERT INTO contact_cards (${keys.map((k) => COLUMNS[k]).join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) RETURNING id`,
        keys.map((k) => data[k]),
      );
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONTACT_CARD_CREATE', targetType: 'CONTACT_CARD', targetId: rows[0].id, payload: { fullName: data.fullName }, ip });
      return toAdmin(await findRow(c, rows[0].id));
    });
    changed('create', card.id);
    return card;
  }

  async function update(id, fields, { actor, ip, self = false }) {
    const allowed = self ? SELF_FIELDS : Object.keys(COLUMNS);
    const keys = Object.keys(fields).filter((k) => allowed.includes(k) && fields[k] !== undefined);
    const card = await db.withTransaction(async (c) => {
      const cur = await findRow(c, id, { lock: true });
      if (!cur) throw new HttpError(404, 'Không tìm thấy thẻ liên hệ');
      if (keys.includes('fullName') && !fields.fullName) throw new HttpError(400, 'Họ tên hiển thị không được để trống');
      if (keys.includes('staffId')) await assertStaffLinkable(c, fields.staffId, id);
      if (keys.length) {
        await c.query(`UPDATE contact_cards SET ${keys.map((k) => `${COLUMNS[k]} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => fields[k]), id]);
        await auditRepository.insert(c, {
          actorId: actor.id, action: 'CONTACT_CARD_UPDATE', targetType: 'CONTACT_CARD', targetId: id, ip,
          payload: { fullName: cur.full_name, fields: keys, self },
        });
      }
      return toAdmin(await findRow(c, id));
    });
    if (keys.length) changed('update', id);
    return card;
  }

  async function remove(id, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const cur = await findRow(c, id, { lock: true });
      if (!cur) throw new HttpError(404, 'Không tìm thấy thẻ liên hệ');
      await c.query('DELETE FROM contact_cards WHERE id = ?', [id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONTACT_CARD_DELETE', targetType: 'CONTACT_CARD', targetId: id, payload: { fullName: cur.full_name }, ip });
    });
    changed('delete', id);
  }

  /** Sắp xếp lại: ids theo thứ tự mới (đánh số 1..n). */
  async function reorder(ids, { actor, ip }) {
    await db.withTransaction(async (c) => {
      for (const [n, id] of ids.entries()) await c.query('UPDATE contact_cards SET order_no = ? WHERE id = ? AND order_no <> ?', [n + 1, id, n + 1]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONTACT_CARD_REORDER', targetType: 'CONTACT_CARD', payload: { ids }, ip });
    });
    changed('reorder', null);
  }

  async function setPhoto(id, dataUrl, { actor, ip, self = false }) {
    const { mime, data } = decodePhoto(dataUrl);
    const card = await db.withTransaction(async (c) => {
      const cur = await findRow(c, id, { lock: true });
      if (!cur) throw new HttpError(404, 'Không tìm thấy thẻ liên hệ');
      await c.query(
        `INSERT INTO contact_card_photos (card_id, mime, data, updated_at) VALUES (?, ?, ?, now())
         ON CONFLICT (card_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()`, [id, mime, data],
      );
      await c.query('UPDATE contact_cards SET photo_version = clock_timestamp() WHERE id = ?', [id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONTACT_CARD_PHOTO', targetType: 'CONTACT_CARD', targetId: id, payload: { fullName: cur.full_name, bytes: data.length, self }, ip });
      return toAdmin(await findRow(c, id));
    });
    changed('photo', id);
    return card;
  }

  async function removePhoto(id, { actor, ip, self = false }) {
    const card = await db.withTransaction(async (c) => {
      const cur = await findRow(c, id, { lock: true });
      if (!cur) throw new HttpError(404, 'Không tìm thấy thẻ liên hệ');
      await c.query('DELETE FROM contact_card_photos WHERE card_id = ?', [id]);
      await c.query('UPDATE contact_cards SET photo_version = NULL WHERE id = ?', [id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONTACT_CARD_PHOTO_DELETE', targetType: 'CONTACT_CARD', targetId: id, payload: { fullName: cur.full_name, self }, ip });
      return toAdmin(await findRow(c, id));
    });
    changed('photo', id);
    return card;
  }

  /** Ảnh để hiển thị; publicOnly = chỉ thẻ đang hiện trên trang Liên hệ. */
  async function photo(id, { publicOnly = true } = {}) {
    const { rows } = await db.query(
      `SELECT p.mime, p.data, cc.photo_version FROM contact_card_photos p JOIN contact_cards cc ON cc.id = p.card_id
        WHERE p.card_id = ?${publicOnly ? ' AND cc.is_visible' : ''}`, [id],
    );
    if (!rows[0]) throw new HttpError(404, 'Không có ảnh');
    return { mime: rows[0].mime, data: rows[0].data, version: versionOf(rows[0]) };
  }

  return { listPublic, listAll, get, findByStaff, cardIdOfStaff, create, update, remove, reorder, setPhoto, removePhoto, photo };
}

module.exports = { createContactCardService, decodePhoto, sniffImage, phoneDisplay, MAX_PHOTO_BYTES };
