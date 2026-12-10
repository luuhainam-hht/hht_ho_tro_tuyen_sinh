'use strict';
/**
 * Ảnh dùng chung (ảnh bìa / thư viện ảnh ngành, ảnh tin tức) lưu BYTEA trong CSDL.
 * Trình duyệt thu nhỏ (≤ 1600 px) trước khi gửi data URL; máy chủ kiểm tra chữ ký tệp (không tin phần khai báo), ≤ 800 KB.
 * URL công khai: /api/media/:id – nội dung một id không bao giờ đổi -> cache 1 năm.
 */
const { HttpError } = require('../utils/httpError');
const { sniffImage } = require('./contactCardService');
const auditRepository = require('../repositories/auditRepository');

const MAX_BYTES = 800 * 1024;
const DATA_URL = /^data:image\/[a-z+.-]+;base64,([A-Za-z0-9+/=\s]+)$/;
const PURPOSES = ['GENERAL', 'MAJOR', 'NEWS', 'SITE'];
const urlOf = (id) => (id ? `/api/media/${id}` : null);

function decodeImage(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl) throw new HttpError(400, 'Thiếu ảnh');
  const m = DATA_URL.exec(dataUrl);
  if (!m) throw new HttpError(400, 'Ảnh phải gửi dạng data:image/...;base64');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_BYTES) throw new HttpError(413, 'Ảnh quá lớn (tối đa 800 KB sau khi thu nhỏ)');
  if (buf.length < 100) throw new HttpError(400, 'Tệp ảnh không hợp lệ');
  const mime = sniffImage(buf);
  if (!mime) throw new HttpError(400, 'Chỉ nhận ảnh JPG, PNG hoặc WebP');
  return { mime, data: buf };
}

function createMediaService({ db }) {
  async function upload({ dataUrl, purpose = 'GENERAL', alt = '' }, { actor, ip }) {
    const { mime, data } = decodeImage(dataUrl);
    const p = PURPOSES.includes(purpose) ? purpose : 'GENERAL';
    const { rows } = await db.query(
      'INSERT INTO media_files (mime, data, purpose, alt, created_by) VALUES (?, ?, ?, ?, ?) RETURNING id, mime, purpose, alt, created_at',
      [mime, data, p, String(alt || '').slice(0, 200), actor?.id ?? null],
    );
    await auditRepository.insert(db, { actorId: actor?.id ?? null, action: 'MEDIA_UPLOAD', targetType: 'MEDIA', targetId: rows[0].id, payload: { purpose: p, bytes: data.length, mime }, ip });
    return { id: Number(rows[0].id), url: urlOf(rows[0].id), mime, bytes: data.length };
  }

  async function get(id) {
    const { rows } = await db.query('SELECT mime, data FROM media_files WHERE id = ?', [id]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy ảnh');
    return rows[0];
  }

  /** Lọc danh sách id ảnh: chỉ giữ id có thật (tránh gắn ảnh không tồn tại). */
  async function existing(ids) {
    const list = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!list.length) return new Set();
    const { rows } = await db.query('SELECT id FROM media_files WHERE id = ANY(?::bigint[])', [list]);
    return new Set(rows.map((r) => Number(r.id)));
  }

  return { upload, get, existing, urlOf };
}

module.exports = { createMediaService, decodeImage, urlOf, MAX_BYTES };
