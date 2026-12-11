'use strict';
const { updateWhitelisted } = require('../utils/sqlUpdate');

const UPDATABLE = new Set(['status', 'assigned_to', 'answer', 'answered_at', 'promote_to_faq', 'faq_id', 'contact_card_id', 'assign_note']);

async function insert(c, h) {
  const { rows } = await c.query(
    `INSERT INTO handoff_requests (session_id, question, contact_name, contact_phone, contact_email, consent, source)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [h.sessionId ?? null, h.question, h.contactName ?? null, h.contactPhone ?? null, h.contactEmail ?? null, h.consent, h.source ?? null],
  );
  return rows[0];
}

const findByIdForUpdate = async (c, id) => (await c.query('SELECT * FROM handoff_requests WHERE id = ? FOR UPDATE', [id])).rows[0] || null;
const update = (c, id, fields) => updateWhitelisted(c, { table: 'handoff_requests', id, fields, allowed: UPDATABLE });

/** mine: id cán bộ – chỉ yêu cầu giao cho cán bộ này (qua tài khoản hoặc thẻ tư vấn gắn tài khoản). */
async function list(c, { status = null, limit = 200, mine = null, channel = null } = {}) {
  const { rows } = await c.query(
    `SELECT h.*, s.full_name AS assigned_to_name, cc.full_name AS card_name, rc.full_name AS requested_card_name, mj.name AS major_name
       FROM handoff_requests h
       LEFT JOIN staff s ON s.id = h.assigned_to
       LEFT JOIN contact_cards cc ON cc.id = h.contact_card_id
       LEFT JOIN contact_cards rc ON rc.id = h.requested_card_id
       LEFT JOIN majors mj ON mj.code = h.major_code
      WHERE (?::text IS NULL OR h.status = ?)
        AND (?::text IS NULL OR h.channel = ?)
        AND (?::bigint IS NULL OR h.assigned_to = ? OR cc.staff_id = ?)
      ORDER BY (h.status IN ('NEW','ASSIGNED')) DESC, h.created_at DESC LIMIT ?`,
    [status, status, channel, channel, mine, mine, mine, limit],
  );
  return rows;
}

const contextMessages = async (c, sessionId) => (sessionId ? (await c.query(
  'SELECT role, content, source, created_at FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 12', [sessionId],
)).rows.reverse() : []);

module.exports = { insert, findByIdForUpdate, update, list, contextMessages };
