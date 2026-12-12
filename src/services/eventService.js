'use strict';
/**
 * Ngày hội tư vấn / tham quan Trường / buổi tư vấn trực tuyến:
 *   - Phòng Tuyển sinh tạo sự kiện (bản nháp -> công bố -> đóng đăng ký / hủy), đặt số chỗ;
 *   - thí sinh đăng ký (họ tên, SĐT xác thực OTP, email không bắt buộc, số người đi cùng);
 *   - chiều hôm trước sự kiện tự gửi tin nhắc (Zalo nếu có mẫu ZNS, không thì SMS) – mỗi người 1 lần;
 *   - cán bộ đánh dấu đã tham dự, xuất danh sách.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const requestContext = require('../utils/requestContext');
const { fill, templateData } = require('../utils/templateData');
const { vnClock, addDays } = require('../utils/time');
const crypto = require('node:crypto');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const genTicket = () => { let x = ''; for (let i = 0; i < 8; i += 1) x += ALPHABET[crypto.randomInt(ALPHABET.length)]; return `SK-${x.slice(0, 4)}-${x.slice(4)}`; };
/** "sk a1b2 c3d4", URL /su-kien.html?ve=SK-…, đọc nhầm O/I/L -> chuẩn SK-XXXX-XXXX hoặc null. */
function normTicket(raw) {
  let t = String(raw || '').trim();
  try { t = new URL(t).searchParams.get('ve') || ''; } catch { /* không phải URL */ }
  t = t.toUpperCase().replace(/[\s-]/g, '');
  if (t.startsWith('SK')) t = t.slice(2);
  t = t.replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(t) ? `SK-${t.slice(0, 4)}-${t.slice(4)}` : null;
}
const maskPhone = (p) => (p ? `${String(p).slice(0, 3)}****${String(p).slice(-3)}` : null);

const KINDS = Object.freeze({ OPEN_DAY: 'Ngày hội tư vấn', CAMPUS_TOUR: 'Tham quan Trường', ONLINE: 'Tư vấn trực tuyến', OTHER: 'Sự kiện khác' });
const STATUSES = Object.freeze({ DRAFT: 'Bản nháp', PUBLISHED: 'Đang nhận đăng ký', CLOSED: 'Đã đóng đăng ký', CANCELLED: 'Đã hủy' });
const noAccent = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const vnFmt = (d, opts) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...opts }).format(new Date(d));

function createEventService({ db, configService, otpService = null, zalo = null, broadcast = () => {}, logger = console }) {
  const cfg = (k, d) => configService.getOr(k, d);
  const SEATS = `COALESCE((SELECT SUM(r.guests) FROM event_registrations r WHERE r.event_id = e.id AND r.status <> 'CANCELLED'), 0)::int`;

  const publicView = (e) => ({
    id: Number(e.id), title: e.title, kind: e.kind, kindLabel: KINDS[e.kind], description: e.description, location: e.location,
    startsAt: e.starts_at, endsAt: e.ends_at, capacity: e.capacity, taken: e.taken,
    remaining: e.capacity ? Math.max(0, e.capacity - e.taken) : null, open: e.status === 'PUBLISHED' && (!e.capacity || e.taken < e.capacity) && new Date(e.starts_at) > new Date(),
  });

  async function publicList() {
    const { rows } = await db.query(
      `SELECT e.*, ${SEATS} AS taken FROM admission_events e
        WHERE e.status IN ('PUBLISHED', 'CLOSED') AND COALESCE(e.ends_at, e.starts_at) > now() - interval '1 day'
        ORDER BY e.starts_at LIMIT 30`,
    );
    return rows.map(publicView);
  }

  async function register(eventId, { fullName, phone, email = null, guests = 1, consent = false, otpToken = null, ip = null }) {
    if (!fullName || !phone) throw new HttpError(400, 'Vui lòng nhập họ tên và số điện thoại');
    if (consent !== true) throw new HttpError(400, 'Bạn cần đồng ý để Nhà trường liên hệ và nhắc lịch sự kiện');
    const needOtp = Boolean(otpService?.required());
    if (needOtp && !otpToken) throw new HttpError(400, 'Vui lòng xác thực số điện thoại bằng mã OTP', 'OTP_REQUIRED');
    const ctx = requestContext.current();
    const out = await db.withTransaction(async (c) => {
      const { rows } = await c.query(`SELECT e.*, ${SEATS} AS taken FROM admission_events e WHERE e.id = ? FOR UPDATE`, [eventId]);
      const e = rows[0];
      if (!e || e.status === 'DRAFT') throw new HttpError(404, 'Không tìm thấy sự kiện');
      if (e.status !== 'PUBLISHED' || new Date(e.starts_at) <= new Date()) throw new HttpError(409, 'Sự kiện đã đóng đăng ký');
      if (needOtp && !(await otpService.consume(c, phone, otpToken))) {
        throw new HttpError(400, 'Mã xác thực số điện thoại không hợp lệ hoặc đã hết hạn, vui lòng xác thực lại', 'OTP_INVALID');
      }
      const { rows: mine } = await c.query('SELECT id, guests, status FROM event_registrations WHERE event_id = ? AND phone = ?', [eventId, phone]);
      const already = mine[0] && mine[0].status !== 'CANCELLED' ? mine[0].guests : 0;
      if (e.capacity && e.taken - already + guests > e.capacity) {
        throw new HttpError(409, `Sự kiện chỉ còn ${Math.max(0, e.capacity - e.taken + already)} chỗ`);
      }
      // Vé QR: giữ nguyên mã cũ khi đăng ký lại (vé đã tải về vẫn dùng được); người đã điểm danh không bị đưa về "đã đăng ký".
      const { rows: up } = await c.query(
        `INSERT INTO event_registrations (event_id, full_name, phone, email, guests, consent, source, ticket_code)
         VALUES (?, ?, ?, ?, ?, TRUE, ?, ?)
         ON CONFLICT (event_id, phone) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email, guests = EXCLUDED.guests,
           status = CASE WHEN event_registrations.status = 'ATTENDED' THEN 'ATTENDED' ELSE 'REGISTERED' END, reminded_at = NULL,
           ticket_code = COALESCE(event_registrations.ticket_code, EXCLUDED.ticket_code)
         RETURNING id, ticket_code, (xmax <> 0) AS updated`, [eventId, fullName, phone, email, guests, ctx.source, genTicket()],
      );
      await auditRepository.insert(c, { actorId: null, action: 'EVENT_REGISTERED', targetType: 'EVENT', targetId: String(eventId), ip, payload: { guests, updated: up[0].updated } });
      return { event: publicView({ ...e, taken: e.taken - already + guests }), updated: up[0].updated, ticket: { code: up[0].ticket_code, fullName, guests } };
    });
    broadcast('EVENT_REGISTERED', { eventId: Number(eventId) });
    return out;
  }

  // ----- Cán bộ -----
  async function adminList() {
    const { rows } = await db.query(
      `SELECT e.*, ${SEATS} AS taken,
              (SELECT COUNT(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status <> 'CANCELLED') AS registrations,
              (SELECT COUNT(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'ATTENDED') AS attended
         FROM admission_events e ORDER BY e.starts_at DESC LIMIT 200`,
    );
    return rows;
  }

  function clean(input) {
    const title = String(input.title || '').trim();
    if (title.length < 3) throw new HttpError(400, 'Tên sự kiện cần ít nhất 3 ký tự');
    if (!input.startsAt || Number.isNaN(Date.parse(input.startsAt))) throw new HttpError(400, 'Thời gian bắt đầu không hợp lệ');
    if (input.endsAt && Date.parse(input.endsAt) < Date.parse(input.startsAt)) throw new HttpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu');
    return {
      title, kind: KINDS[input.kind] ? input.kind : 'OPEN_DAY', description: String(input.description || '').trim(), location: String(input.location || '').trim(),
      startsAt: new Date(input.startsAt).toISOString(), endsAt: input.endsAt ? new Date(input.endsAt).toISOString() : null,
      capacity: input.capacity ? Number(input.capacity) : null, status: STATUSES[input.status] ? input.status : 'DRAFT',
    };
  }

  async function save(id, input, { actor, ip }) {
    const x = clean(input);
    const row = await db.withTransaction(async (c) => {
      let r;
      if (id) {
        ({ rows: [r] } = await c.query(
          `UPDATE admission_events SET title = ?, kind = ?, description = ?, location = ?, starts_at = ?, ends_at = ?, capacity = ?, status = ?, updated_at = now()
            WHERE id = ? RETURNING *`, [x.title, x.kind, x.description, x.location, x.startsAt, x.endsAt, x.capacity, x.status, id]));
        if (!r) throw new HttpError(404, 'Không tìm thấy sự kiện');
      } else {
        ({ rows: [r] } = await c.query(
          `INSERT INTO admission_events (title, kind, description, location, starts_at, ends_at, capacity, status, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [x.title, x.kind, x.description, x.location, x.startsAt, x.endsAt, x.capacity, x.status, actor.id]));
      }
      await auditRepository.insert(c, { actorId: actor.id, action: id ? 'EVENT_UPDATED' : 'EVENT_CREATED', targetType: 'EVENT', targetId: String(r.id), ip, payload: { title: x.title, status: x.status } });
      return r;
    });
    broadcast('EVENTS_UPDATED', { id: Number(row.id) });
    return row;
  }

  async function remove(id, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows } = await c.query('SELECT (SELECT COUNT(*)::int FROM event_registrations WHERE event_id = ?) AS n', [id]);
      if (rows[0].n) throw new HttpError(409, 'Sự kiện đã có người đăng ký: hãy chuyển sang "Đã hủy" thay vì xóa');
      const { rowCount } = await c.query('DELETE FROM admission_events WHERE id = ?', [id]);
      if (!rowCount) throw new HttpError(404, 'Không tìm thấy sự kiện');
      await auditRepository.insert(c, { actorId: actor.id, action: 'EVENT_DELETED', targetType: 'EVENT', targetId: String(id), ip });
    });
    broadcast('EVENTS_UPDATED', { id: Number(id) });
    return { deleted: true };
  }

  async function registrations(eventId) {
    const { rows } = await db.query('SELECT * FROM event_registrations WHERE event_id = ? ORDER BY created_at', [eventId]);
    return rows;
  }

  // ----- Vé QR -----
  async function findTicket(code) {
    const t = normTicket(code);
    if (!t) return null;
    const { rows } = await db.query(
      `SELECT r.*, e.title, e.location, e.starts_at, e.ends_at, e.kind, e.status AS event_status, e.id AS ev_id
         FROM event_registrations r JOIN admission_events e ON e.id = r.event_id WHERE r.ticket_code = ?`, [t]);
    return rows[0] || null;
  }
  const ticketView = (r) => ({
    code: r.ticket_code, fullName: r.full_name, phone: maskPhone(r.phone), guests: r.guests, status: r.status, checkedInAt: r.checked_in_at,
    event: { id: Number(r.ev_id), title: r.title, kindLabel: KINDS[r.kind], location: r.location, startsAt: r.starts_at, endsAt: r.ends_at, cancelled: r.event_status === 'CANCELLED' },
  });

  /** Thí sinh mở lại vé (quét QR bằng camera điện thoại thường hoặc bấm đường dẫn đã lưu). */
  async function ticket(code) {
    const r = await findTicket(code);
    if (!r || r.event_status === 'DRAFT') throw new HttpError(404, 'Không tìm thấy vé, vui lòng kiểm tra lại mã');
    return ticketView(r);
  }

  /**
   * Cán bộ quét vé ở cửa: đánh dấu đã tham dự. eventId (nếu có) = sự kiện đang điểm danh, vé của sự kiện khác bị báo.
   * Quét lại vé đã điểm danh: báo "đã điểm danh lúc…" (không ghi lại).
   */
  async function checkIn(code, { eventId = null, actor, ip }) {
    const r = await findTicket(code);
    if (!r) throw new HttpError(404, 'Vé không hợp lệ hoặc không có trong hệ thống');
    if (eventId && Number(r.ev_id) !== Number(eventId)) throw new HttpError(409, `Vé này của sự kiện khác: ${r.title}`);
    if (r.status === 'CANCELLED') throw new HttpError(409, `Lượt đăng ký của ${r.full_name || 'thí sinh'} đã hủy`);
    if (r.status === 'ATTENDED') return { ...ticketView(r), already: true };
    const { rows } = await db.query(
      `UPDATE event_registrations SET status = 'ATTENDED', checked_in_at = now(), checked_in_by = ? WHERE id = ? AND status <> 'ATTENDED' RETURNING checked_in_at`,
      [actor.id, r.id]);
    await auditRepository.insert(db, { actorId: actor.id, action: 'EVENT_CHECK_IN', targetType: 'EVENT', targetId: String(r.ev_id), ip, payload: { regId: Number(r.id) } });
    broadcast('EVENT_REGISTERED', { eventId: Number(r.ev_id) });
    return { ...ticketView({ ...r, status: 'ATTENDED', checked_in_at: rows[0]?.checked_in_at || new Date() }), already: !rows[0] };
  }

  async function setAttendance(regId, status, { actor, ip }) {
    if (!['REGISTERED', 'ATTENDED', 'CANCELLED'].includes(status)) throw new HttpError(400, 'Trạng thái không hợp lệ');
    const { rows } = await db.query(
      `UPDATE event_registrations SET status = ?, checked_in_at = CASE WHEN ? = 'ATTENDED' THEN COALESCE(checked_in_at, now()) ELSE NULL END,
              checked_in_by = CASE WHEN ? = 'ATTENDED' THEN COALESCE(checked_in_by, ?) ELSE NULL END
        WHERE id = ? RETURNING event_id`, [status, status, status, actor.id, regId]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy lượt đăng ký');
    await auditRepository.insert(db, { actorId: actor.id, action: 'EVENT_ATTENDANCE', targetType: 'EVENT', targetId: String(rows[0].event_id), ip, payload: { regId, status } });
    return { ok: true };
  }

  /**
   * Nhắc lịch sự kiện: từ giờ nhắc (APPOINTMENT_REMIND_HOUR) hôm trước ngày sự kiện, mỗi người một tin.
   * Zalo (mẫu ZALO_ZNS_EVENT_TEMPLATE_ID) nếu đã cấu hình, lỗi/không có thì SMS (SMS_EVENT_TEMPLATE, cần cổng SMS).
   */
  async function remindTick(now = new Date()) {
    if (cfg('EVENT_REMIND_ENABLED', true) !== true) return 0;
    const clock = vnClock(now);
    if (clock.hour < cfg('APPOINTMENT_REMIND_HOUR', 17)) return 0;
    const zaloTpl = cfg('ZALO_ZNS_EVENT_TEMPLATE_ID', '');
    const smsOn = Boolean(cfg('SMS_GATEWAY_URL', ''));
    if (!zaloTpl && !smsOn) return 0;
    const tomorrow = addDays(clock.date, 1);
    // "Giữ chỗ" trước khi gửi: nhiều máy chủ chạy cùng lúc không gửi trùng.
    const { rows } = await db.query(
      `UPDATE event_registrations r SET reminded_at = now()
         FROM admission_events e
        WHERE r.id IN (SELECT r2.id FROM event_registrations r2 JOIN admission_events e2 ON e2.id = r2.event_id
                        WHERE r2.status = 'REGISTERED' AND r2.reminded_at IS NULL AND r2.consent AND r2.phone IS NOT NULL
                          AND e2.status IN ('PUBLISHED', 'CLOSED') AND (e2.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = ?::date
                        LIMIT 50 FOR UPDATE OF r2 SKIP LOCKED)
          AND e.id = r.event_id
       RETURNING r.id, r.full_name, r.phone, e.title, e.starts_at, e.location`, [tomorrow],
    );
    let sent = 0;
    for (const r of rows) {
      const vars = {
        name: r.full_name || 'bạn', title: r.title, date: vnFmt(r.starts_at, { day: '2-digit', month: '2-digit', year: 'numeric' }),
        time: vnFmt(r.starts_at, { hour: '2-digit', minute: '2-digit', hour12: false }), location: r.location || cfg('SUBMISSION_ADDRESS', ''), hotline: cfg('HOTLINE', ''),
      };
      try {
        let done = false;
        if (zaloTpl && zalo) {
          try {
            await zalo.sendTemplate(r.phone, zaloTpl, templateData(cfg('ZALO_ZNS_EVENT_DATA', ''), vars), { purpose: 'nhắc sự kiện' });
            done = true;
          } catch (err) { if (!smsOn) throw err; }
        }
        if (!done) await otpService.sendSms(r.phone, noAccent(fill(cfg('SMS_EVENT_TEMPLATE', ''), vars)), { purpose: 'nhắc sự kiện' });
        sent += 1;
      } catch (err) {
        logger.warn?.(`[sự kiện] nhắc ${r.id} lỗi: ${err.message}`);
      }
    }
    return sent;
  }

  /**
   * Người cần nhắc tay: đăng ký sự kiện diễn ra hôm nay/ngày mai (giờ VN) mà chưa được nhắc – dùng khi chưa có
   * mẫu Zalo/cổng SMS, hoặc tin tự động lỗi. autoOn cho biết hệ thống có tự nhắc được không.
   */
  async function remindDue(now = new Date()) {
    const today = vnClock(now).date;
    const { rows } = await db.query(
      `SELECT r.id, r.full_name, r.phone, r.guests, r.reminded_at, e.id AS event_id, e.title, e.starts_at, e.location
         FROM event_registrations r JOIN admission_events e ON e.id = r.event_id
        WHERE r.status = 'REGISTERED' AND r.phone IS NOT NULL AND e.status IN ('PUBLISHED', 'CLOSED')
          AND (e.starts_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN ?::date AND ?::date
        ORDER BY e.starts_at, r.created_at LIMIT 500`, [today, addDays(today, 1)],
    );
    const autoOn = cfg('EVENT_REMIND_ENABLED', true) === true && Boolean(cfg('ZALO_ZNS_EVENT_TEMPLATE_ID', '') || cfg('SMS_GATEWAY_URL', ''));
    return {
      autoOn,
      items: rows.map((r) => ({
        ...r, date: vnFmt(r.starts_at, { day: '2-digit', month: '2-digit', year: 'numeric' }), time: vnFmt(r.starts_at, { hour: '2-digit', minute: '2-digit', hour12: false }),
      })),
    };
  }
  async function markReminded(regId, { actor, ip }) {
    const { rows } = await db.query('UPDATE event_registrations SET reminded_at = COALESCE(reminded_at, now()) WHERE id = ? RETURNING event_id', [regId]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy lượt đăng ký');
    await auditRepository.insert(db, { actorId: actor.id, action: 'EVENT_REMINDED_MANUAL', targetType: 'EVENT', targetId: String(rows[0].event_id), ip, payload: { regId } });
    return { ok: true };
  }

  return { publicList, register, adminList, save, remove, registrations, setAttendance, ticket, checkIn, normTicket, remindTick, remindDue, markReminded, KINDS, STATUSES };
}

module.exports = { createEventService, KINDS, STATUSES };
