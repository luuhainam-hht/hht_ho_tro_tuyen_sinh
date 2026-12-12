'use strict';
const { updateWhitelisted } = require('../utils/sqlUpdate');

const UPDATABLE = new Set(['slot_id', 'status', 'reschedule_count', 'checked_in_at', 'completed_at', 'cancelled_at',
  'remind_status', 'reminded_at', 'remind_channel', 'remind_error']);
const SLOT_UPDATABLE = new Set(['capacity', 'is_closed', 'booked_count']);

const findSlotForUpdate = async (c, id) => (await c.query('SELECT * FROM appointment_slots WHERE id = ? FOR UPDATE', [id])).rows[0] || null;
/** Khóa nhiều slot theo thứ tự id tăng dần -> hai lượt đổi lịch chéo nhau không deadlock. */
async function lockSlotsOrdered(c, ids) {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  const out = new Map();
  for (const id of sorted) out.set(id, await findSlotForUpdate(c, id));
  return out;
}
const adjustBooked = (c, slotId, delta) => c.query('UPDATE appointment_slots SET booked_count = booked_count + ? WHERE id = ?', [delta, slotId]);
const updateSlot = (c, id, fields) => updateWhitelisted(c, { table: 'appointment_slots', id, fields, allowed: SLOT_UPDATABLE });

async function insertSlot(c, { date, start, end, capacity }) {
  const res = await c.query(
    `INSERT INTO appointment_slots (slot_date, start_time, end_time, capacity) VALUES (?, ?, ?, ?)
     ON CONFLICT (slot_date, start_time) DO NOTHING`,
    [date, start, end, capacity],
  );
  return res.rowCount;
}

async function listOpenSlots(c, { from, to, minStartUtc }) {
  const { rows } = await c.query(
    `SELECT s.id, s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time,
            s.capacity, s.booked_count, (s.capacity - s.booked_count) AS remaining
       FROM appointment_slots s
      WHERE s.slot_date BETWEEN ?::date AND ?::date AND NOT s.is_closed
        AND NOT EXISTS (SELECT 1 FROM holidays h WHERE h.day = s.slot_date)
        AND (s.slot_date + s.start_time) AT TIME ZONE 'Asia/Ho_Chi_Minh' >= ?::timestamptz
      ORDER BY s.slot_date, s.start_time`,
    [from, to, minStartUtc],
  );
  return rows;
}

async function listSlotsForAdmin(c, { from, to }) {
  const { rows } = await c.query(
    `SELECT s.id, s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time,
            s.capacity, s.booked_count, s.is_closed, (h.day IS NOT NULL) AS is_holiday, h.reason AS holiday_reason
       FROM appointment_slots s LEFT JOIN holidays h ON h.day = s.slot_date
      WHERE s.slot_date BETWEEN ?::date AND ?::date ORDER BY s.slot_date, s.start_time`,
    [from, to],
  );
  return rows;
}

async function insert(c, a) {
  const { rows } = await c.query(
    `INSERT INTO appointments (id, code, slot_id, audience, major_code, checklist_snapshot, contact_name, contact_phone, contact_email, consent, visitor_hash,
                               contact_address, phone_verified, source, academic_score)
     VALUES (?, ?, ?, ?, ?, ?::jsonb, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    [a.id, a.code, a.slotId, a.audience, a.majorCode ?? null, JSON.stringify(a.checklistSnapshot), a.contactName ?? null,
      a.contactPhone ?? null, a.contactEmail ?? null, a.consent, a.visitorHash ?? null, a.contactAddress ?? null, Boolean(a.phoneVerified),
      a.source ?? null, a.academicScore ?? null],
  );
  return rows[0];
}

const findByCodeForUpdate = async (c, code) => (await c.query('SELECT * FROM appointments WHERE code = ? FOR UPDATE', [code])).rows[0] || null;

async function findViewByCode(c, code) {
  const { rows } = await c.query(
    `SELECT a.id, a.code, a.status, a.audience, a.major_code, m.name AS major_name, a.checklist_snapshot, a.reschedule_count,
            a.contact_name, a.contact_phone, a.contact_email, a.contact_address, a.academic_score, a.phone_verified, a.checked_in_at, a.completed_at, a.cancelled_at, a.created_at,
            s.id AS slot_id, s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time
       FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id LEFT JOIN majors m ON m.code = a.major_code
      WHERE a.code = ?`,
    [code],
  );
  return rows[0] || null;
}

const update = (c, id, fields) => updateWhitelisted(c, { table: 'appointments', id, fields, allowed: UPDATABLE });

async function countActive(c, { visitorHash, phone }) {
  const { rows } = await c.query(
    `SELECT COUNT(*)::int AS n FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id
      WHERE a.status = 'BOOKED' AND s.slot_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
        AND ((?::text IS NOT NULL AND a.visitor_hash = ?) OR (?::text IS NOT NULL AND a.contact_phone = ?))`,
    [visitorHash, visitorHash, phone, phone],
  );
  return rows[0].n;
}

async function listByDate(c, date) {
  const { rows } = await c.query(
    `SELECT a.id, a.code, a.status, a.audience, a.major_code, m.name AS major_name, a.contact_name, a.contact_phone, a.contact_email,
            a.contact_address, a.academic_score, a.phone_verified, a.created_at,
            a.checklist_snapshot, a.checked_in_at, a.completed_at, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time
       FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id LEFT JOIN majors m ON m.code = a.major_code
      WHERE s.slot_date = ?::date ORDER BY s.start_time, a.created_at`,
    [date],
  );
  return rows;
}

/** Lịch BOOKED của các ngày đã qua -> NO_SHOW (job cuối ngày). */
const listOverdueBookedIds = async (c, today) => (await c.query(
  `SELECT a.id FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE a.status = 'BOOKED' AND s.slot_date < ?::date`, [today],
)).rows.map((r) => r.id);

async function insertHistory(c, { appointmentId, fromStatus, toStatus, actorId = null, note = null }) {
  await c.query(
    'INSERT INTO appointment_history (appointment_id, from_status, to_status, actor_id, note) VALUES (?, ?, ?, ?, ?)',
    [appointmentId, fromStatus, toStatus, actorId, note],
  );
}

/** Lịch sử trạng thái của 1 lịch hẹn (cũ -> mới). by_staff: chỉ cho biết có cán bộ thao tác, không lộ danh tính. */
async function listHistory(c, appointmentId) {
  const { rows } = await c.query(
    `SELECT from_status, to_status, note, (actor_id IS NOT NULL) AS by_staff, created_at
       FROM appointment_history WHERE appointment_id = ? ORDER BY created_at, id`,
    [appointmentId],
  );
  return rows;
}

/** Lấy lại mã hẹn: khớp ĐÚNG cả SĐT đã khai và ngày hẹn; bỏ lịch đã hủy/vắng. */
async function findByPhoneAndDate(c, { phone, date }) {
  const { rows } = await c.query(
    `SELECT a.code, a.status, s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time
       FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id
      WHERE a.contact_phone = ? AND s.slot_date = ?::date AND a.status IN ('BOOKED', 'CHECKED_IN', 'COMPLETED')
      ORDER BY s.start_time, a.created_at LIMIT 5`,
    [phone, date],
  );
  return rows;
}

const listHolidays = async (c, from, to) => (await c.query('SELECT day::text AS day, reason FROM holidays WHERE day BETWEEN ?::date AND ?::date ORDER BY day', [from, to])).rows;
const upsertHoliday = (c, day, reason) => c.query('INSERT INTO holidays (day, reason) VALUES (?, ?) ON CONFLICT (day) DO UPDATE SET reason = EXCLUDED.reason', [day, reason]);
const deleteHoliday = (c, day) => c.query('DELETE FROM holidays WHERE day = ?', [day]);
const countBookedOnDate = async (c, day) => (await c.query(
  "SELECT COUNT(*)::int AS n FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE s.slot_date = ?::date AND a.status = 'BOOKED'", [day],
)).rows[0].n;

// ---------- Giới hạn hồ sơ theo ngày ----------
const ACTIVE = ['BOOKED', 'CHECKED_IN', 'COMPLETED'];
/** Số hồ sơ (lịch hẹn còn hiệu lực hoặc đã nộp) của một ngày. */
const countOnDate = async (c, day) => (await c.query(
  'SELECT COUNT(*)::int AS n FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE s.slot_date = ?::date AND a.status = ANY(?::text[])', [day, ACTIVE],
)).rows[0].n;
/** Map ngày -> số hồ sơ, cho khoảng ngày. */
async function countByDate(c, from, to) {
  const { rows } = await c.query(
    `SELECT s.slot_date::text AS day, COUNT(a.id)::int AS n FROM appointment_slots s
       LEFT JOIN appointments a ON a.slot_id = s.id AND a.status = ANY(?::text[])
      WHERE s.slot_date BETWEEN ?::date AND ?::date GROUP BY s.slot_date`, [ACTIVE, from, to],
  );
  return new Map(rows.map((r) => [r.day, r.n]));
}
async function dayLimits(c, from, to) {
  const { rows } = await c.query('SELECT day::text AS day, max_bookings FROM appointment_day_limits WHERE day BETWEEN ?::date AND ?::date', [from, to]);
  return new Map(rows.map((r) => [r.day, r.max_bookings]));
}
const upsertDayLimit = (c, day, max, actorId) => c.query(
  `INSERT INTO appointment_day_limits (day, max_bookings, updated_by) VALUES (?, ?, ?)
   ON CONFLICT (day) DO UPDATE SET max_bookings = EXCLUDED.max_bookings, updated_by = EXCLUDED.updated_by, updated_at = now()`, [day, max, actorId],
);
const deleteDayLimit = (c, day) => c.query('DELETE FROM appointment_day_limits WHERE day = ?', [day]);

// ---------- Danh sách / xuất file cho cán bộ ----------
const LIST_COLUMNS = `a.id, a.code, a.status, a.audience, a.major_code, m.name AS major_name, a.contact_name, a.contact_phone, a.contact_email,
  a.contact_address, a.academic_score, a.phone_verified, a.reschedule_count, a.checklist_snapshot, a.created_at, a.checked_in_at, a.completed_at, a.cancelled_at,
  a.remind_status, a.remind_channel, a.reminded_at, a.remind_error,
  s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time`;

function listWhere({ from, to, status, q, majorCode }) {
  const where = ['s.slot_date BETWEEN ?::date AND ?::date'];
  const params = [from, to];
  if (status) { where.push('a.status = ?'); params.push(status); }
  if (majorCode) { where.push('a.major_code = ?'); params.push(majorCode); }
  if (q) {
    where.push('(a.code ILIKE ? OR a.contact_name ILIKE ? OR a.contact_phone LIKE ? OR a.contact_email ILIKE ?)');
    const like = `%${q.replace(/[%_\\]/g, (ch) => `\\${ch}`)}%`;
    params.push(like, like, `%${q.replace(/\D/g, '') || q}%`, like);
  }
  return { sql: where.join(' AND '), params };
}

async function listForAdmin(c, filter, { limit = 50, offset = 0 } = {}) {
  const { sql, params } = listWhere(filter);
  const base = `FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id LEFT JOIN majors m ON m.code = a.major_code WHERE ${sql}`;
  const [{ rows }, { rows: cnt }] = await Promise.all([
    c.query(`SELECT ${LIST_COLUMNS} ${base} ORDER BY s.slot_date DESC, s.start_time DESC, a.created_at DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    c.query(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE a.status = 'COMPLETED')::int AS completed,
                    COUNT(*) FILTER (WHERE a.status = 'BOOKED')::int AS booked, COUNT(*) FILTER (WHERE a.status = 'CHECKED_IN')::int AS checked_in,
                    COUNT(*) FILTER (WHERE a.status = 'CANCELLED')::int AS cancelled, COUNT(*) FILTER (WHERE a.status = 'NO_SHOW')::int AS no_show ${base}`, params),
  ]);
  return { items: rows, total: cnt[0].n, counts: cnt[0] };
}

/** Lịch sử thay đổi của các lịch hẹn trong bộ lọc (xuất file). */
async function historyForAdmin(c, filter) {
  const { sql, params } = listWhere(filter);
  const { rows } = await c.query(
    `SELECT a.code, h.from_status, h.to_status, h.note, h.created_at, st.full_name AS actor_name
       FROM appointment_history h JOIN appointments a ON a.id = h.appointment_id JOIN appointment_slots s ON s.id = a.slot_id
       LEFT JOIN majors m ON m.code = a.major_code LEFT JOIN staff st ON st.id = h.actor_id
      WHERE ${sql} ORDER BY h.created_at, h.id LIMIT 50000`, params,
  );
  return rows;
}

module.exports = {
  countOnDate, countByDate, dayLimits, upsertDayLimit, deleteDayLimit, listForAdmin, historyForAdmin, ACTIVE,
  findSlotForUpdate, lockSlotsOrdered, adjustBooked, updateSlot, insertSlot, listOpenSlots, listSlotsForAdmin, insert,
  findByCodeForUpdate, findViewByCode, update, countActive, listByDate, listOverdueBookedIds, insertHistory, listHistory, findByPhoneAndDate,
  listHolidays, upsertHoliday, deleteHoliday, countBookedOnDate,
};
