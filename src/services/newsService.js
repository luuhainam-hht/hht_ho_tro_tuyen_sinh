'use strict';
/**
 * Tin tức tuyển sinh: Phòng Tuyển sinh soạn (DRAFT), đăng (PUBLISHED), ẩn (HIDDEN), ghim lên đầu.
 * Trang công khai chỉ thấy tin PUBLISHED có published_at <= now() (hẹn giờ đăng được).
 * Tin đã đăng cũng là tri thức của trợ lý (liveKnowledge đọc news_posts).
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const { urlOf } = require('./mediaService');

const CATEGORIES = Object.freeze({
  TUYEN_SINH: 'Tuyển sinh', THONG_BAO: 'Thông báo', SU_KIEN: 'Sự kiện', HUONG_NGHIEP: 'Hướng nghiệp', HOC_BONG: 'Học bổng',
});
const STATUSES = ['DRAFT', 'PUBLISHED', 'HIDDEN'];
const PAGE_SIZE = 9;

function slugify(s) {
  const base = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/, '');
  return base.length >= 3 ? base : `tin-${base || 'moi'}`;
}

const toPublic = (r, { withBody = false } = {}) => ({
  id: Number(r.id), slug: r.slug, title: r.title, summary: r.summary, category: r.category, categoryLabel: CATEGORIES[r.category] || r.category,
  coverUrl: urlOf(r.cover_media_id), isPinned: r.is_pinned, publishedAt: r.published_at, views: r.views,
  ...(withBody ? { body: r.body, updatedAt: r.updated_at } : {}),
});
const toAdmin = (r) => ({ ...toPublic(r, { withBody: true }), status: r.status, coverMediaId: r.cover_media_id ? Number(r.cover_media_id) : null, authorName: r.author_name || null, createdAt: r.created_at });

function createNewsService({ db, broadcast = () => {}, mediaService = null }) {
  const changed = (action, id) => broadcast('NEWS_UPDATED', { action, id });

  async function listPublic({ category = null, q = null, page = 1, size = PAGE_SIZE } = {}) {
    const where = ["status = 'PUBLISHED'", 'published_at <= now()'];
    const params = [];
    if (category) { where.push('category = ?'); params.push(category); }
    if (q) { where.push('(title ILIKE ? OR summary ILIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
    const w = where.join(' AND ');
    const lim = Math.min(Math.max(size, 1), 30);
    const off = (Math.max(page, 1) - 1) * lim;
    const [{ rows }, { rows: cnt }] = await Promise.all([
      db.query(`SELECT * FROM news_posts WHERE ${w} ORDER BY is_pinned DESC, published_at DESC, id DESC LIMIT ? OFFSET ?`, [...params, lim, off]),
      db.query(`SELECT COUNT(*)::int AS n FROM news_posts WHERE ${w}`, params),
    ]);
    return { items: rows.map((r) => toPublic(r)), total: cnt[0].n, page: Math.max(page, 1), pageSize: lim, categories: CATEGORIES };
  }

  async function detail(slug) {
    const { rows } = await db.query(
      "UPDATE news_posts SET views = views + 1 WHERE slug = ? AND status = 'PUBLISHED' AND published_at <= now() RETURNING *", [slug],
    );
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy tin');
    const { rows: rel } = await db.query(
      `SELECT * FROM news_posts WHERE status = 'PUBLISHED' AND published_at <= now() AND id <> ?
        ORDER BY (category = ?) DESC, published_at DESC LIMIT 4`, [rows[0].id, rows[0].category],
    );
    return { ...toPublic(rows[0], { withBody: true }), related: rel.map((r) => toPublic(r)) };
  }

  async function listAdmin({ status = null } = {}) {
    const { rows } = await db.query(
      `SELECT n.*, s.full_name AS author_name FROM news_posts n LEFT JOIN staff s ON s.id = n.author_id
        WHERE (?::text IS NULL OR n.status = ?) ORDER BY n.is_pinned DESC, COALESCE(n.published_at, n.created_at) DESC, n.id DESC LIMIT 500`, [status, status],
    );
    return { items: rows.map(toAdmin), categories: CATEGORIES };
  }

  function fields(body, { creating }) {
    const f = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
    const str = (k, label, min, max) => {
      const v = String(body[k] ?? '').replace(/\r\n/g, '\n').trim();
      if (v.length < min) throw new HttpError(400, `${label} cần ít nhất ${min} ký tự`);
      if (v.length > max) throw new HttpError(400, `${label} không dài quá ${max} ký tự`);
      return v;
    };
    if (creating || has('title')) f.title = str('title', 'Tiêu đề', 5, 250);
    if (has('summary')) f.summary = str('summary', 'Tóm tắt', 0, 600);
    if (has('body')) f.body = str('body', 'Nội dung', 0, 30000);
    if (has('category')) {
      if (!CATEGORIES[body.category]) throw new HttpError(400, 'Chuyên mục không hợp lệ');
      f.category = body.category;
    }
    if (has('status')) {
      if (!STATUSES.includes(body.status)) throw new HttpError(400, 'Trạng thái không hợp lệ');
      f.status = body.status;
    }
    if (has('isPinned')) f.is_pinned = body.isPinned === true;
    if (has('coverMediaId')) f.cover_media_id = body.coverMediaId ? Number(body.coverMediaId) : null;
    if (has('publishedAt') && body.publishedAt) {
      const d = new Date(body.publishedAt);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'Ngày đăng không hợp lệ');
      f.published_at = d.toISOString();
    }
    if (has('slug') && body.slug) {
      const s = slugify(body.slug);
      if (!/^[a-z0-9-]{3,120}$/.test(s)) throw new HttpError(400, 'Đường dẫn tin chỉ gồm chữ không dấu, số, gạch nối');
      f.slug = s;
    }
    return f;
  }

  async function uniqueSlug(c, base, exceptId = null) {
    let slug = base; let i = 2;
    // eslint-disable-next-line no-await-in-loop
    while ((await c.query('SELECT 1 FROM news_posts WHERE slug = ? AND (?::bigint IS NULL OR id <> ?)', [slug, exceptId, exceptId])).rows.length) slug = `${base}-${i++}`.slice(0, 120);
    return slug;
  }

  async function checkCover(f) {
    if (f.cover_media_id && mediaService && !(await mediaService.existing([f.cover_media_id])).has(f.cover_media_id)) throw new HttpError(400, 'Ảnh bìa không tồn tại – tải lại ảnh');
  }

  async function create(body, { actor, ip }) {
    const f = fields(body, { creating: true });
    await checkCover(f);
    if (f.status === 'PUBLISHED' && !f.published_at) f.published_at = new Date().toISOString();
    const row = await db.withTransaction(async (c) => {
      f.slug = await uniqueSlug(c, f.slug || slugify(f.title));
      f.author_id = actor.id;
      const cols = Object.keys(f);
      const { rows } = await c.query(`INSERT INTO news_posts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) RETURNING *`, cols.map((k) => f[k]));
      await auditRepository.insert(c, { actorId: actor.id, action: 'NEWS_CREATE', targetType: 'NEWS', targetId: rows[0].id, payload: { title: f.title, status: rows[0].status }, ip });
      return rows[0];
    });
    changed('CREATE', row.id);
    return toAdmin(row);
  }

  async function update(id, body, { actor, ip }) {
    const f = fields(body, { creating: false });
    if (!Object.keys(f).length) throw new HttpError(400, 'Chưa có thay đổi');
    await checkCover(f);
    const row = await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query('SELECT * FROM news_posts WHERE id = ? FOR UPDATE', [id]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy tin');
      if (f.status === 'PUBLISHED' && !cur[0].published_at && !f.published_at) f.published_at = new Date().toISOString();
      if (f.slug && f.slug !== cur[0].slug) f.slug = await uniqueSlug(c, f.slug, id);
      const cols = Object.keys(f);
      const { rows } = await c.query(`UPDATE news_posts SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`, [...cols.map((k) => f[k]), id]);
      const changes = Object.fromEntries(cols.filter((k) => k !== 'body').map((k) => [k, { from: cur[0][k], to: rows[0][k] }]));
      if (f.body !== undefined && f.body !== cur[0].body) changes.body = 'Sửa nội dung';
      await auditRepository.insert(c, { actorId: actor.id, action: 'NEWS_UPDATE', targetType: 'NEWS', targetId: id, payload: { title: rows[0].title, changes }, ip });
      return rows[0];
    });
    changed('UPDATE', id);
    return toAdmin(row);
  }

  async function remove(id, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows } = await c.query('DELETE FROM news_posts WHERE id = ? RETURNING id, title, status', [id]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy tin');
      await auditRepository.insert(c, { actorId: actor.id, action: 'NEWS_DELETE', targetType: 'NEWS', targetId: id, payload: { title: rows[0].title, status: rows[0].status }, ip });
    });
    changed('DELETE', id);
    return { ok: true };
  }

  /** Tin đã đăng cho trợ lý (tri thức sống). */
  async function forKnowledge(limit = 30) {
    const { rows } = await db.query(
      `SELECT slug, title, summary, body, category, published_at FROM news_posts WHERE status = 'PUBLISHED' AND published_at <= now()
        ORDER BY is_pinned DESC, published_at DESC LIMIT ?`, [limit],
    );
    return rows;
  }

  return { listPublic, detail, listAdmin, create, update, remove, forKnowledge, CATEGORIES };
}

module.exports = { createNewsService, slugify, CATEGORIES };
