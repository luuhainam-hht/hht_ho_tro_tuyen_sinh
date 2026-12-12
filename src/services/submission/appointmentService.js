'use strict';
const requestContext = require('../../utils/requestContext');
/**
 * M6 (nhánh "chuẩn bị ở nhà") – Đặt lịch hẹn nộp hồ sơ. KHÔNG cấp số thứ tự; thí sinh nhận MÃ HẸN.
 *   BOOKED -> CHECKED_IN -> COMPLETED      BOOKED -> CANCELLED      BOOKED -> NO_SHOW (job cuối ngày)
 * Mỗi chuyển trạng thái: withTransaction -> FOR UPDATE -> kiểm tra trạng thái nguồn -> cập nhật
 * -> appointment_history (+ audit_logs nếu cán bộ thao tác) -> COMMIT -> broadcast.
 * Chống đặt vượt sức chứa: khóa dòng slot (FOR UPDATE) + CHECK booked_count <= capacity ở DB.
 */
const { HttpError } = require('../../utils/httpError');
const { uuid } = require('../../utils/crypto');
const { NOW } = require('../../utils/sqlUpdate');
const { vnToday, addDays, vnDateTime } = require('../../utils/time');
const { AUDIENCES } = require('../../constants/catalog');
const appointmentRepository = require('../../repositories/appointmentRepository');
const admissionItemRepository = require('../../repositories/admissionItemRepository');
const auditRepository = require('../../repositories/auditRepository');
const checklistService = require('./checklistService');
const appointmentCode = require('./appointmentCode');
const slotPlanner = require('./slotPlanner');

const CODE_MAX_ATTEMPTS = 5;
const TRANSITIONS = { BOOKED: ['CHECKED_IN', 'CANCELLED', 'NO_SHOW'], CHECKED_IN: ['COMPLETED'], COMPLETED: [], CANCELLED: [], NO_SHOW: [] };
const EVENT = { CANCELLED: 'APPOINTMENT_CANCELLED', CHECKED_IN: 'APPOINTMENT_CHECKED_IN', COMPLETED: 'APPOINTMENT_COMPLETED', NO_SHOW: 'APPOINTMENT_NO_SHOW' };

const maskName = (n) => (n ? n.trim().split(/\s+/).map((w, i, a) => (i === a.length - 1 ? w : `${w[0]}.`)).join(' ') : null);

function createAppointmentService({ db, configService, broadcast, quotaService = null, otpService = null }) {
  const cfg = () => ({
    timeSlots: configService.get('OFFICE_TIME_SLOTS'),
    workingDays: configService.get('OFFICE_WORKING_DAYS'),
    slotMinutes: configService.get('APPOINTMENT_SLOT_MINUTES'),
    capacity: configService.get('APPOINTMENT_CAPACITY_PER_SLOT'),
  });
  const assertEnabled = () => {
    if (!configService.get('APPOINTMENT_ENABLED')) throw new HttpError(403, 'Chức năng đặt lịch nộp hồ sơ đang tạm dừng');
  };
  const parseCode = (raw) => {
    const code = appointmentCode.normalize(raw);
    if (!code) throw new HttpError(404, 'Mã hẹn không hợp lệ');
    return code;
  };
  /** Giới hạn hồ sơ của ngày: giới hạn riêng ngày đó (Phòng Tuyển sinh đặt) > APPOINTMENT_DAILY_LIMIT; 0/không đặt = không giới hạn. */
  const effectiveLimit = (override) => {
    if (override !== undefined && override !== null) return override;
    const d = configService.getOr('APPOINTMENT_DAILY_LIMIT', 0);
    return d > 0 ? d : null;
  };
  const warnAt = () => configService.getOr('APPOINTMENT_WARN_REMAINING', 20);

  /** Khóa theo ngày (advisory lock trong transaction) rồi kiểm tra còn chỗ theo giới hạn ngày. */
  async function assertDayCapacity(c, date) {
    await c.query('SELECT pg_advisory_xact_lock(hashtext(?))', [`hht:appt-day:${date}`]);
    const limit = effectiveLimit((await appointmentRepository.dayLimits(c, date, date)).get(date));
    if (limit === null) return;
    const n = await appointmentRepository.countOnDate(c, date);
    if (n >= limit) throw new HttpError(409, `Ngày ${date.split('-').reverse().join('/')} đã nhận đủ ${limit} hồ sơ, vui lòng chọn ngày khác`);
  }
  const slotDate = (slot) => (typeof slot.slot_date === 'string' ? slot.slot_date : slot.slot_date.toISOString().slice(0, 10));

  const minStart = (now = new Date()) => new Date(now.getTime() + configService.get('APPOINTMENT_MIN_LEAD_HOURS') * 3_600_000);

  async function generateSlots(now = new Date()) {
    const today = vnToday(now);
    const days = configService.get('APPOINTMENT_DAYS_AHEAD');
    const holidays = new Set((await appointmentRepository.listHolidays(db, today, addDays(today, days))).map((h) => h.day));
    let created = 0;
    for (let i = 0; i <= days; i += 1) {
      for (const s of slotPlanner.plan(addDays(today, i), cfg(), holidays)) created += await appointmentRepository.insertSlot(db, s);
    }
    return { created };
  }

  async function availableSlots({ from, to } = {}, now = new Date()) {
    assertEnabled();
    const today = vnToday(now);
    const last = addDays(today, configService.get('APPOINTMENT_DAYS_AHEAD'));
    const f = from && from > today ? from : today;
    const t = to && to < last ? to : last;
    const slots = await appointmentRepository.listOpenSlots(db, { from: f, to: t, minStartUtc: minStart(now).toISOString() });
    const [limits, counts] = await Promise.all([appointmentRepository.dayLimits(db, f, t), appointmentRepository.countByDate(db, f, t)]);
    const days = new Map();
    for (const s of slots) {
      if (!days.has(s.slot_date)) days.set(s.slot_date, { date: s.slot_date, remaining: 0, slots: [] });
      const d = days.get(s.slot_date);
      d.slots.push(s);
      d.remaining += s.remaining;
    }
    // Giới hạn hồ sơ theo ngày: số chỗ còn = min(tổng chỗ trống các khung, giới hạn ngày − đã nhận). Hết thì khóa mọi khung.
    const warn = warnAt();
    for (const d of days.values()) {
      const limit = effectiveLimit(limits.get(d.date));
      const booked = counts.get(d.date) || 0;
      d.dailyLimit = limit;
      d.booked = booked;
      if (limit !== null) {
        const left = Math.max(0, limit - booked);
        d.remaining = Math.min(d.remaining, left);
        if (left === 0) d.slots.forEach((s) => { s.remaining = 0; });
        else d.slots.forEach((s) => { s.remaining = Math.min(s.remaining, left); });
      }
      d.full = d.remaining <= 0;
      d.warn = !d.full && d.remaining <= warn;
    }
    return { from: f, to: t, warnAt: warn, days: [...days.values()] };
  }

  async function evaluateChecklist({ audience, majorCode = null, confirmedDocCodes = [] }) {
    if (!AUDIENCES[audience]) throw new HttpError(400, 'Đối tượng hồ sơ không hợp lệ');
    const items = await admissionItemRepository.list(db, { year: configService.get('CURRENT_ADMISSION_YEAR'), kind: 'DOC_CHECKLIST', audience, majorCode });
    return { items, ...checklistService.evaluate(items, confirmedDocCodes) };
  }

  async function book(input, now = new Date()) {
    // Đọc nguồn thí sinh TRƯỚC khi vào giao dịch (lấy kết nối từ pool có thể mất ngữ cảnh yêu cầu).
    const { source } = requestContext.current();
    assertEnabled();
    const {
      audience, majorCode = null, slotId, confirmedDocCodes = [], contactName = null, contactPhone = null, contactEmail = null, contactAddress = null, academicScore = null,
      consent = false, visitorHash, otpToken = null,
    } = input;
    // Liên hệ bắt buộc: họ tên, SĐT (xác thực OTP); email chỉ bắt buộc khi bật APPOINTMENT_REQUIRE_EMAIL; địa chỉ không bắt buộc.
    if (configService.getOr('APPOINTMENT_REQUIRE_CONTACT', true)) {
      const needEmail = configService.getOr('APPOINTMENT_REQUIRE_EMAIL', false) === true;
      const miss = [!contactName && 'họ tên', !contactPhone && 'số điện thoại', needEmail && !contactEmail && 'email'].filter(Boolean);
      if (miss.length) throw new HttpError(400, `Vui lòng nhập ${miss.join(', ')}`);
      if (consent !== true) throw new HttpError(400, 'Bạn cần đồng ý cho nhà trường dùng thông tin liên hệ để nhắc lịch');
    }
    const needOtp = Boolean(otpService?.required() && contactPhone);
    if (needOtp && !otpToken) throw new HttpError(400, 'Vui lòng xác thực số điện thoại bằng mã OTP', 'OTP_REQUIRED');
    const check = await evaluateChecklist({ audience, majorCode, confirmedDocCodes });
    // Mặc định bật: thiếu giấy bắt buộc thì không cho đặt (giao diện đã chặn ở bước 1, đây là chốt chặn phía máy chủ).
    if (configService.getOr('APPOINTMENT_REQUIRE_COMPLETE', true) && !check.complete) {
      const names = check.missingMandatory.map((m) => m.title).join('; ');
      throw Object.assign(new HttpError(409, `Bạn cần đánh dấu đủ giấy tờ bắt buộc trước khi đặt lịch. Còn thiếu: ${names}`, 'CHECKLIST_INCOMPLETE'), { details: check.missingMandatory });
    }
    if ((contactPhone || contactEmail) && consent !== true) {
      throw new HttpError(400, 'Bạn cần đồng ý cho nhà trường dùng thông tin liên hệ để nhắc lịch');
    }
    if (await appointmentRepository.countActive(db, { visitorHash, phone: contactPhone }) >= configService.get('APPOINTMENT_MAX_ACTIVE_PER_VISITOR')) {
      throw new HttpError(409, 'Bạn đang có lịch hẹn chưa diễn ra. Hãy dùng mã hẹn để đổi lịch hoặc hủy lịch cũ trước khi đặt lịch mới.');
    }

    const appt = await db.withTransaction(async (c) => {
      const slot = await appointmentRepository.findSlotForUpdate(c, slotId);
      assertSlotBookable(slot, now);
      await assertDayCapacity(c, slotDate(slot));
      if (quotaService) await quotaService.assertCanBook(c, majorCode);
      let phoneVerified = false;
      if (needOtp) {
        phoneVerified = await otpService.consume(c, contactPhone, otpToken);
        if (!phoneVerified) throw new HttpError(400, 'Mã xác thực số điện thoại không hợp lệ hoặc đã hết hạn, vui lòng xác thực lại', 'OTP_INVALID');
      }
      await appointmentRepository.adjustBooked(c, slotId, 1);
      let row = null;
      for (let attempt = 0; attempt < CODE_MAX_ATTEMPTS && !row; attempt += 1) {
        // SAVEPOINT: trùng mã (23505) không làm hỏng cả transaction, chỉ thử lại mã khác.
        await c.query('SAVEPOINT appt_code');
        try {
          row = await appointmentRepository.insert(c, {
            source,
            id: uuid(), code: appointmentCode.generate(), slotId, audience, majorCode, checklistSnapshot: check.snapshot,
            contactName, contactPhone, contactEmail, contactAddress, academicScore: academicScore === null ? null : Math.round(academicScore * 100) / 100, phoneVerified, consent: Boolean(consent && (contactPhone || contactEmail)), visitorHash,
          });
        } catch (err) {
          await c.query('ROLLBACK TO SAVEPOINT appt_code');
          if (err.code !== '23505' || !/code/.test(err.constraint || err.detail || '')) throw err;
        }
      }
      if (!row) throw new HttpError(503, 'Không tạo được mã hẹn, vui lòng thử lại');
      await appointmentRepository.insertHistory(c, { appointmentId: row.id, fromStatus: null, toStatus: 'BOOKED' });
      return row;
    });
    broadcast('APPOINTMENT_BOOKED', { code: appt.code, slotId: Number(slotId) });
    return view(appt.code, { includeContact: false });
  }

  function assertSlotBookable(slot, now) {
    if (!slot) throw new HttpError(404, 'Không tìm thấy khung giờ');
    if (slot.is_closed) throw new HttpError(409, 'Khung giờ này đã đóng, vui lòng chọn khung khác');
    const date = typeof slot.slot_date === 'string' ? slot.slot_date : slot.slot_date.toISOString().slice(0, 10);
    const start = vnDateTime(date, String(slot.start_time).slice(0, 5));
    if (start < minStart(now)) throw new HttpError(409, 'Khung giờ đã qua hoặc quá sát giờ, vui lòng chọn khung muộn hơn');
    if (date > addDays(vnToday(now), configService.get('APPOINTMENT_DAYS_AHEAD'))) throw new HttpError(409, 'Chưa mở đặt lịch cho ngày này');
    if (slot.booked_count >= slot.capacity) throw new HttpError(409, 'Khung giờ này vừa hết chỗ, vui lòng chọn khung khác');
  }

  async function view(rawCode, { includeContact = false } = {}) {
    const code = parseCode(rawCode);
    const a = await appointmentRepository.findViewByCode(db, code);
    if (!a) throw new HttpError(404, 'Không tìm thấy lịch hẹn với mã này');
    const out = {
      code: a.code, status: a.status, audience: a.audience, audienceLabel: AUDIENCES[a.audience], majorCode: a.major_code, majorName: a.major_name,
      date: a.slot_date, startTime: a.start_time, endTime: a.end_time, slotId: Number(a.slot_id),
      address: configService.get('SUBMISSION_ADDRESS'), checklist: a.checklist_snapshot, rescheduleCount: a.reschedule_count,
      rescheduleLeft: Math.max(0, configService.get('APPOINTMENT_MAX_RESCHEDULE') - a.reschedule_count),
      contactName: maskName(a.contact_name), trackUrl: `/hen.html?code=${a.code}`, createdAt: a.created_at,
      checkedInAt: a.checked_in_at, completedAt: a.completed_at, cancelledAt: a.cancelled_at,
      hasPhone: Boolean(a.contact_phone), personalDataErased: !a.contact_name && !a.contact_phone && !a.contact_email && !a.contact_address,
      history: (await appointmentRepository.listHistory(db, a.id)).map((h) => ({
        from: h.from_status, to: h.to_status, at: h.created_at, byStaff: h.by_staff,
        kind: h.from_status === 'BOOKED' && h.to_status === 'BOOKED' ? 'RESCHEDULED' : h.to_status,
      })),
    };
    if (includeContact) Object.assign(out, { contactName: a.contact_name, contactPhone: a.contact_phone, contactEmail: a.contact_email, contactAddress: a.contact_address, academicScore: a.academic_score === null || a.academic_score === undefined ? null : Number(a.academic_score), phoneVerified: a.phone_verified });
    return out;
  }

  /**
   * Quên mã hẹn: thí sinh nhập SĐT đã khai lúc đặt + ngày hẹn -> trả lại mã.
   * Phải khớp cả hai (SĐT một mình là thông tin dễ biết); route có rate-limit riêng chặt hơn tra cứu mã.
   * Không trả họ tên/email; lịch đặt không khai SĐT thì không lấy lại được (đúng thiết kế "mã là chìa khóa").
   */
  async function recover({ phone, date }) {
    if (!phone || !date) throw new HttpError(400, 'Cần nhập số điện thoại đã khai khi đặt lịch và ngày hẹn');
    const rows = await appointmentRepository.findByPhoneAndDate(db, { phone, date });
    if (!rows.length) throw new HttpError(404, 'Không tìm thấy lịch hẹn khớp số điện thoại và ngày hẹn. Lịch đặt không khai số điện thoại thì không lấy lại được mã – vui lòng liên hệ hotline.');
    return { items: rows.map((r) => ({ code: r.code, status: r.status, date: r.slot_date, startTime: r.start_time, endTime: r.end_time })) };
  }

  /** Khung chung cho chuyển trạng thái. actor = null: thí sinh/hệ thống (không ghi audit). */
  async function transition(rawCode, to, { actor = null, ip = null, note = null, assert } = {}) {
    const code = parseCode(rawCode);
    const appt = await db.withTransaction(async (c) => {
      const a = await appointmentRepository.findByCodeForUpdate(c, code);
      if (!a) throw new HttpError(404, 'Không tìm thấy lịch hẹn với mã này');
      if (!TRANSITIONS[a.status].includes(to)) throw new HttpError(409, `Lịch hẹn đang ở trạng thái ${a.status}, không thể chuyển sang ${to}`);
      if (assert) await assert(c, a);
      const fields = { status: to };
      if (to === 'CANCELLED') fields.cancelled_at = NOW;
      if (to === 'CHECKED_IN') fields.checked_in_at = NOW;
      if (to === 'COMPLETED') fields.completed_at = NOW;
      if (to === 'CANCELLED' || to === 'NO_SHOW') {
        await appointmentRepository.findSlotForUpdate(c, a.slot_id);
        // Hủy thì trả chỗ; vắng mặt (ngày đã qua) không cần trả nhưng giữ số liệu khớp sức chứa.
        if (to === 'CANCELLED') await appointmentRepository.adjustBooked(c, a.slot_id, -1);
      }
      const updated = await appointmentRepository.update(c, a.id, fields);
      await appointmentRepository.insertHistory(c, { appointmentId: a.id, fromStatus: a.status, toStatus: to, actorId: actor?.id ?? null, note });
      if (actor) await auditRepository.insert(c, { actorId: actor.id, action: `APPOINTMENT_${to}`, targetType: 'APPOINTMENT', targetId: a.code, reason: note, ip });
      return updated;
    });
    broadcast(EVENT[to], { code: appt.code });
    return view(appt.code, { includeContact: Boolean(actor) });
  }

  const cancel = (code, opts = {}) => transition(code, 'CANCELLED', opts);

  /**
   * Thí sinh tự xóa thông tin cá nhân của lịch hẹn (quyền xóa dữ liệu – Nghị định 13/2023/NĐ-CP).
   * - Lịch chưa diễn ra: hủy lịch (trả chỗ) rồi xóa; đã hủy/vắng: xóa ngay.
   * - Đã check-in / đã nộp hồ sơ: không tự xóa (hồ sơ tuyển sinh Nhà trường phải lưu theo quy chế) -> liên hệ Phòng TS.
   * - Có SĐT thì phải nhập đúng 4 số cuối: người chỉ nhặt được mã hẹn không xóa được dữ liệu của người khác.
   * Xóa: họ tên, SĐT, email, địa chỉ. Giữ mã, ngày giờ, ngành, lịch sử trạng thái (không định danh) cho thống kê.
   */
  async function erasePersonalData(rawCode, { phoneLast4 = '', ip = null } = {}) {
    const code = parseCode(rawCode);
    const result = await db.withTransaction(async (c) => {
      const a = await appointmentRepository.findByCodeForUpdate(c, code);
      if (!a) throw new HttpError(404, 'Không tìm thấy lịch hẹn với mã này');
      if (a.status === 'CHECKED_IN' || a.status === 'COMPLETED') {
        throw new HttpError(409, 'Hồ sơ đã được tiếp nhận nên thông tin do Nhà trường lưu theo quy chế tuyển sinh. Vui lòng liên hệ Phòng Tuyển sinh nếu muốn rút hồ sơ.');
      }
      if (!a.contact_name && !a.contact_phone && !a.contact_email && !a.contact_address) return { already: true, code: a.code };
      if (a.contact_phone) {
        const digits = String(a.contact_phone).replace(/\D/g, '');
        if (!/^\d{4}$/.test(String(phoneLast4)) || !digits.endsWith(String(phoneLast4))) throw new HttpError(400, 'Bốn số cuối điện thoại không khớp với số đã khai khi đặt lịch');
      }
      const wasBooked = a.status === 'BOOKED';
      if (wasBooked) {
        await appointmentRepository.findSlotForUpdate(c, a.slot_id);
        await appointmentRepository.adjustBooked(c, a.slot_id, -1);
      }
      await c.query(
        `UPDATE appointments SET contact_name = NULL, contact_phone = NULL, contact_email = NULL, contact_address = NULL,
           status = CASE WHEN status = 'BOOKED' THEN 'CANCELLED' ELSE status END,
           cancelled_at = CASE WHEN status = 'BOOKED' THEN now() ELSE cancelled_at END, updated_at = now() WHERE id = ?`, [a.id],
      );
      if (wasBooked) await appointmentRepository.insertHistory(c, { appointmentId: a.id, fromStatus: 'BOOKED', toStatus: 'CANCELLED', note: 'Thí sinh hủy và yêu cầu xóa thông tin cá nhân' });
      await auditRepository.insert(c, { actorId: null, action: 'APPOINTMENT_ERASED', targetType: 'APPOINTMENT', targetId: a.code, payload: { cancelled: wasBooked }, ip });
      return { code: a.code, cancelled: wasBooked };
    });
    if (result.cancelled) broadcast(EVENT.CANCELLED, { code: result.code });
    return { ok: true, ...result, appointment: await view(result.code) };
  }
  const complete = (code, opts) => transition(code, 'COMPLETED', opts);
  const checkIn = (code, opts) => transition(code, 'CHECKED_IN', {
    ...opts,
    assert: async (c, a) => {
      const { rows } = await c.query('SELECT slot_date::text AS d FROM appointment_slots WHERE id = ?', [a.slot_id]);
      if (rows[0].d !== vnToday()) throw new HttpError(409, `Lịch hẹn của ngày ${rows[0].d.split('-').reverse().join('/')}, không phải hôm nay`);
    },
  });

  async function reschedule(rawCode, newSlotId, now = new Date()) {
    assertEnabled();
    const code = parseCode(rawCode);
    const appt = await db.withTransaction(async (c) => {
      const a = await appointmentRepository.findByCodeForUpdate(c, code);
      if (!a) throw new HttpError(404, 'Không tìm thấy lịch hẹn với mã này');
      if (a.status !== 'BOOKED') throw new HttpError(409, 'Chỉ đổi được lịch hẹn chưa diễn ra');
      if (Number(a.slot_id) === Number(newSlotId)) throw new HttpError(400, 'Bạn đang chọn đúng khung giờ hiện tại');
      if (a.reschedule_count >= configService.get('APPOINTMENT_MAX_RESCHEDULE')) throw new HttpError(409, 'Bạn đã hết số lần đổi lịch');
      // Khóa 2 slot theo id tăng dần: hai người đổi chéo nhau cùng lúc không bị deadlock.
      const slots = await appointmentRepository.lockSlotsOrdered(c, [Number(a.slot_id), Number(newSlotId)]);
      const target = slots.get(Number(newSlotId));
      assertSlotBookable(target, now);
      if (slotDate(target) !== slotDate(slots.get(Number(a.slot_id)))) await assertDayCapacity(c, slotDate(target));
      await appointmentRepository.adjustBooked(c, a.slot_id, -1);
      await appointmentRepository.adjustBooked(c, newSlotId, 1);
      const updated = await appointmentRepository.update(c, a.id, {
        slot_id: newSlotId, reschedule_count: a.reschedule_count + 1, remind_status: null, reminded_at: null, remind_channel: null, remind_error: null, // ngày mới -> nhắc lại
      });
      await appointmentRepository.insertHistory(c, { appointmentId: a.id, fromStatus: 'BOOKED', toStatus: 'BOOKED', note: `Đổi khung ${a.slot_id} -> ${newSlotId}` });
      return updated;
    });
    broadcast('APPOINTMENT_RESCHEDULED', { code: appt.code });
    return view(appt.code);
  }

  /** Job APPOINTMENT_NO_SHOW: lịch BOOKED của các ngày đã qua -> NO_SHOW (từng lịch một transaction). */
  async function markNoShows(now = new Date()) {
    const ids = await appointmentRepository.listOverdueBookedIds(db, vnToday(now));
    let n = 0;
    for (const id of ids) {
      const { rows } = await db.query('SELECT code FROM appointments WHERE id = ?', [id]);
      try { await transition(rows[0].code, 'NO_SHOW', { note: 'Hệ thống: không đến theo lịch hẹn' }); n += 1; } catch (err) { if (err.status !== 409) throw err; }
    }
    return { noShow: n };
  }

  function ics(a) {
    const toUtc = (d, t) => vnDateTime(d, t).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const esc = (s) => String(s).replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
    return [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//HHT Tuyen sinh AI//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:${a.code}@hht-tuyensinh`, `DTSTAMP:${toUtc(vnToday(), '00:00')}`,
      `DTSTART:${toUtc(a.date, a.startTime)}`, `DTEND:${toUtc(a.date, a.endTime)}`,
      `SUMMARY:${esc(`Nộp hồ sơ tuyển sinh – mã ${a.code}`)}`,
      `LOCATION:${esc(a.address)}`,
      `DESCRIPTION:${esc(`Mang theo đủ giấy tờ trong danh mục hồ sơ. Xuất trình mã hẹn ${a.code} tại bàn tiếp nhận.`)}`,
      'BEGIN:VALARM', 'TRIGGER:-PT2H', 'ACTION:DISPLAY', 'DESCRIPTION:Nhắc lịch nộp hồ sơ', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
  }

  // ----- Quản trị -----
  async function adminDay(date) {
    const override = (await appointmentRepository.dayLimits(db, date, date)).get(date);
    return {
      date,
      dailyLimit: effectiveLimit(override), dayOverride: override ?? null, booked: await appointmentRepository.countOnDate(db, date), warnAt: warnAt(),
      slots: await appointmentRepository.listSlotsForAdmin(db, { from: date, to: date }),
      appointments: await appointmentRepository.listByDate(db, date),
    };
  }

  async function adminCalendar({ from, to }) {
    const today = vnToday();
    const f = from || today;
    const t = to || addDays(f, configService.get('APPOINTMENT_DAYS_AHEAD'));
    const [slots, holidays, limits, counts] = await Promise.all([
      appointmentRepository.listSlotsForAdmin(db, { from: f, to: t }), appointmentRepository.listHolidays(db, f, t),
      appointmentRepository.dayLimits(db, f, t), appointmentRepository.countByDate(db, f, t),
    ]);
    const days = [...new Set(slots.map((s) => s.slot_date))].map((d) => {
      const cap = slots.filter((s) => s.slot_date === d && !s.is_closed).reduce((n, s) => n + s.capacity, 0);
      const limit = effectiveLimit(limits.get(d));
      const booked = counts.get(d) || 0;
      const max = limit === null ? cap : Math.min(cap, limit);
      const remaining = Math.max(0, max - booked);
      return { date: d, capacity: cap, dailyLimit: limit, dayOverride: limits.has(d) ? limits.get(d) : null, booked, max, remaining, warn: remaining > 0 && remaining <= warnAt(), full: remaining <= 0 };
    });
    return { from: f, to: t, slots, holidays, days, defaultDailyLimit: effectiveLimit(undefined), warnAt: warnAt() };
  }

  /** Đặt giới hạn hồ sơ riêng một ngày (max = null: bỏ, dùng giới hạn chung). */
  async function setDayLimit({ day, max, actor, ip }) {
    await db.withTransaction(async (c) => {
      const before = (await appointmentRepository.dayLimits(c, day, day)).get(day) ?? null;
      if (max === null || max === undefined) await appointmentRepository.deleteDayLimit(c, day);
      else await appointmentRepository.upsertDayLimit(c, day, max, actor.id);
      await auditRepository.insert(c, { actorId: actor.id, action: max === null || max === undefined ? 'DAY_LIMIT_REMOVE' : 'DAY_LIMIT_SET', targetType: 'APPOINTMENT', targetId: `day:${day}`, payload: { from: before, to: max ?? null }, ip });
    });
    broadcast('APPOINTMENT_DAY_LIMIT', { day });
    return { day, max: max ?? null, booked: await appointmentRepository.countOnDate(db, day) };
  }

  /** Danh sách lịch hẹn cho cán bộ (lọc theo khoảng ngày hẹn, trạng thái, ngành, từ khóa). */
  async function adminList(filter, page = {}) {
    const f = { ...filter, from: filter.from || addDays(vnToday(), -30), to: filter.to || addDays(vnToday(), configService.get('APPOINTMENT_DAYS_AHEAD')) };
    return { ...f, ...(await appointmentRepository.listForAdmin(db, f, page)) };
  }

  /** Dữ liệu xuất Excel/CSV: lịch hẹn + lịch sử thay đổi. */
  async function exportData(filter, { actor, ip, format }) {
    const f = { ...filter, from: filter.from || addDays(vnToday(), -365), to: filter.to || addDays(vnToday(), 365) };
    const { items } = await appointmentRepository.listForAdmin(db, f, { limit: 50000, offset: 0 });
    const history = await appointmentRepository.historyForAdmin(db, f);
    await auditRepository.insert(db, { actorId: actor.id, action: 'APPOINTMENT_EXPORT', targetType: 'APPOINTMENT', targetId: null, payload: { ...f, format, rows: items.length }, ip });
    return { filter: f, items, history };
  }

  async function updateSlot(id, { capacity, isClosed, actor, ip }) {
    const slot = await db.withTransaction(async (c) => {
      const s = await appointmentRepository.findSlotForUpdate(c, id);
      if (!s) throw new HttpError(404, 'Không tìm thấy khung giờ');
      if (capacity !== undefined && capacity < s.booked_count) throw new HttpError(409, `Khung đã có ${s.booked_count} lịch, không thể giảm sức chứa xuống ${capacity}`);
      const u = await appointmentRepository.updateSlot(c, id, { capacity, is_closed: isClosed });
      await auditRepository.insert(c, { actorId: actor.id, action: 'SLOT_UPDATE', targetType: 'APPOINTMENT', targetId: `slot:${id}`, payload: { capacity, isClosed, booked: s.booked_count }, ip });
      return u;
    });
    return { slot, affectedBookings: isClosed ? slot.booked_count : 0 };
  }

  async function setHoliday({ day, reason, remove = false, actor, ip }) {
    const affected = await appointmentRepository.countBookedOnDate(db, day);
    await db.withTransaction(async (c) => {
      if (remove) await appointmentRepository.deleteHoliday(c, day);
      else await appointmentRepository.upsertHoliday(c, day, reason);
      await auditRepository.insert(c, { actorId: actor.id, action: remove ? 'HOLIDAY_REMOVE' : 'HOLIDAY_SET', targetType: 'APPOINTMENT', targetId: `day:${day}`, reason, payload: { affected }, ip });
    });
    return { day, affectedBookings: affected };
  }

  return {
    generateSlots, availableSlots, evaluateChecklist, book, view, recover, cancel, erasePersonalData, reschedule, checkIn, complete, markNoShows, ics,
    adminDay, adminCalendar, updateSlot, setHoliday, parseCode, setDayLimit, adminList, exportData, effectiveLimit,
  };
}

module.exports = { createAppointmentService, maskName };
