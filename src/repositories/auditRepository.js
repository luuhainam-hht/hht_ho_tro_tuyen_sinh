'use strict';
const { EventEmitter } = require('node:events');

/** Phát sự kiện mỗi khi ghi nhật ký: bộ báo Telegram nghe để gửi cảnh báo bảo mật ngay (không chờ lượt 60 giây). */
const events = new EventEmitter();
events.setMaxListeners(20);

async function insert(c, { actorId, action, targetType, targetId = null, reason = null, payload = {}, ip = null }) {
  await c.query(
    `INSERT INTO audit_logs (actor_id, action, target_type, target_id, reason, payload, ip)
     VALUES (?, ?, ?, ?, ?, ?::jsonb, ?)`,
    [actorId, action, targetType, targetId === null ? null : String(targetId), reason, JSON.stringify(payload), ip],
  );
  events.emit('insert', { action, payload });
}

async function list(c, { limit = 100, targetType = null } = {}) {
  const { rows } = await c.query(
    `SELECT a.*, s.full_name AS actor_name FROM audit_logs a LEFT JOIN staff s ON s.id = a.actor_id
      WHERE (?::text IS NULL OR a.target_type = ?) ORDER BY a.id DESC LIMIT ?`,
    [targetType, targetType, limit],
  );
  return rows;
}

/**
 * Tìm nhật ký có lọc + phân trang.
 *  targetTypes: giới hạn loại đối tượng (null = mọi loại); configKeys: với CONFIG chỉ lấy các khóa này (null = mọi khóa);
 *  actorId: chỉ thao tác của một người; from/to: ngày (giờ Việt Nam, tính cả ngày); q: tìm trong mã đối tượng/thao tác/nội dung.
 */
function where({ targetTypes = null, configKeys = null, actorId = null, action = null, targetType = null, from = null, to = null, q = null }) {
  const w = ['TRUE'];
  const p = [];
  if (targetTypes) { w.push('a.target_type = ANY(?::text[])'); p.push(targetTypes); }
  if (configKeys) { w.push("(a.target_type <> 'CONFIG' OR a.target_id = ANY(?::text[]))"); p.push(configKeys); }
  if (actorId) { w.push('a.actor_id = ?'); p.push(actorId); }
  if (action) { w.push('a.action = ?'); p.push(action); }
  if (targetType) { w.push('a.target_type = ?'); p.push(targetType); }
  if (from) { w.push("a.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'"); p.push(from); }
  if (to) { w.push("a.created_at < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')"); p.push(to); }
  if (q) {
    const like = `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    w.push('(a.target_id ILIKE ? OR a.action ILIKE ? OR a.payload::text ILIKE ? OR COALESCE(a.reason, \'\') ILIKE ? OR s.full_name ILIKE ?)');
    p.push(like, like, like, like, like);
  }
  return { sql: w.join(' AND '), params: p };
}

async function search(c, filter, { limit = 50, offset = 0 } = {}) {
  const { sql, params } = where(filter);
  const base = `FROM audit_logs a LEFT JOIN staff s ON s.id = a.actor_id WHERE ${sql}`;
  const [{ rows }, { rows: cnt }] = await Promise.all([
    c.query(`SELECT a.id, a.actor_id, a.action, a.target_type, a.target_id, a.reason, a.payload, a.ip, a.created_at, s.full_name AS actor_name, s.username AS actor_username
             ${base} ORDER BY a.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    c.query(`SELECT COUNT(*)::int AS n ${base}`, params),
  ]);
  return { items: rows, total: cnt[0].n };
}

/** Danh sách người đã có thao tác (ô lọc "Người thao tác") và các loại thao tác. */
async function facets(c, filter) {
  const { sql, params } = where({ targetTypes: filter.targetTypes, configKeys: filter.configKeys, actorId: filter.actorId });
  const [{ rows: actors }, { rows: actions }] = await Promise.all([
    c.query(`SELECT DISTINCT a.actor_id AS id, s.full_name AS name FROM audit_logs a LEFT JOIN staff s ON s.id = a.actor_id WHERE ${sql} AND a.actor_id IS NOT NULL ORDER BY name`, params),
    c.query(`SELECT a.action, COUNT(*)::int AS n FROM audit_logs a LEFT JOIN staff s ON s.id = a.actor_id WHERE ${sql} GROUP BY a.action ORDER BY a.action`, params),
  ]);
  return { actors, actions };
}

module.exports = { events, insert, list, search, facets };
