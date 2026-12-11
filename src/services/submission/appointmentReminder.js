'use strict';
/**
 * Nhắc lịch hẹn nộp hồ sơ: chiều hôm trước ngày hẹn, gửi thí sinh tin nhắc qua Zalo (tin mẫu ZBS) hoặc SMS.
 * Giảm thí sinh vắng hẹn – nguyên nhân chính làm phí khung giờ.
 *
 *  - Chỉ lịch BOOKED, ngày hẹn = ngày mai (giờ VN), có SĐT (thí sinh đã đồng ý nhận nhắc lịch khi đặt).
 *  - Mỗi lịch nhắc ĐÚNG 1 lần: "giữ chỗ" bằng UPDATE … SKIP LOCKED rồi mới gửi -> nhiều máy chủ chạy cùng lúc không gửi trùng.
 *  - Gửi hỏng: ghi remind_status FAILED + lỗi (không thử lại liên tục làm phiền thí sinh / tốn tiền); thống kê vào báo cáo Telegram.
 *  - Kênh: APPOINTMENT_REMIND_CHANNEL = ZALO | SMS | ZALO_SMS (Zalo trước, lỗi thì SMS).
 */
const { vnToday, addDays } = require('../../utils/time');

const fmtDate = (d) => { const [y, m, dd] = String(d).slice(0, 10).split('-'); return `${dd}/${m}/${y}`; };
const fmtTime = (t) => String(t).slice(0, 5);
const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const noAccent = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

function createAppointmentReminder({ db, configService, zalo, sendSms, logger = console, now = () => new Date() }) {
  const cfg = (k, d) => configService.getOr(k, d);

  function vnHour() {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hour12: false }).format(now())) % 24;
  }

  async function sendOne(a) {
    const vars = {
      name: a.contact_name || 'bạn', code: a.code, date: fmtDate(a.slot_date), time: fmtTime(a.start_time),
      end: fmtTime(a.end_time), address: cfg('SUBMISSION_ADDRESS', ''), hotline: cfg('HOTLINE', ''),
    };
    const channel = cfg('APPOINTMENT_REMIND_CHANNEL', 'ZALO_SMS');
    if (channel === 'ZALO' || channel === 'ZALO_SMS') {
      try {
        let map = {};
        try { map = JSON.parse(cfg('ZALO_ZNS_REMIND_DATA', '') || '{}'); } catch { map = {}; }
        const data = Object.fromEntries(Object.entries(map).map(([k, v]) => [k, fill(v, vars).slice(0, 100)]));
        await zalo.sendTemplate(a.contact_phone, cfg('ZALO_ZNS_REMIND_TEMPLATE_ID', ''), data, { purpose: 'tin nhắc lịch' });
        return 'ZALO';
      } catch (err) {
        if (channel === 'ZALO') throw err;
        logger.warn?.(`[nhắc lịch] ${a.code}: Zalo lỗi (${err.message}), gửi SMS`);
      }
    }
    await sendSms(a.contact_phone, noAccent(fill(cfg('SMS_REMIND_TEMPLATE', ''), vars)), { purpose: 'tin nhắc lịch' });
    return 'SMS';
  }

  /** Lượt định kỳ (10 phút/lần). Trả {sent, failed} hoặc null nếu chưa tới giờ / đang tắt. */
  async function tick({ force = false } = {}) {
    if (cfg('APPOINTMENT_REMIND_ENABLED', false) !== true) return null;
    if (!force && vnHour() < Number(cfg('APPOINTMENT_REMIND_HOUR', 17))) return null;
    const tomorrow = addDays(vnToday(), 1);
    const out = { sent: 0, failed: 0 };
    for (let round = 0; round < 10; round += 1) {
      // Giữ chỗ 20 lịch: đánh dấu SENDING trước khi gửi -> máy chủ khác bỏ qua (SKIP LOCKED + điều kiện remind_status)
      const { rows } = await db.query(
        `UPDATE appointments a SET remind_status = 'SENDING', reminded_at = now()
           FROM appointment_slots s
          WHERE a.id IN (SELECT a2.id FROM appointments a2 JOIN appointment_slots s2 ON s2.id = a2.slot_id
                          WHERE a2.status = 'BOOKED' AND a2.remind_status IS NULL AND a2.contact_phone IS NOT NULL AND s2.slot_date = ?
                          ORDER BY a2.id LIMIT 20 FOR UPDATE OF a2 SKIP LOCKED)
            AND s.id = a.slot_id
        RETURNING a.id, a.code, a.contact_name, a.contact_phone, s.slot_date, s.start_time, s.end_time`, [tomorrow],
      );
      if (!rows.length) break;
      for (const a of rows) {
        try {
          const ch = await sendOne(a);
          await db.query("UPDATE appointments SET remind_status = 'SENT', remind_channel = ?, remind_error = NULL WHERE id = ?", [ch, a.id]);
          out.sent += 1;
        } catch (err) {
          await db.query("UPDATE appointments SET remind_status = 'FAILED', remind_error = ? WHERE id = ?", [String(err.message).slice(0, 300), a.id]);
          out.failed += 1;
        }
      }
    }
    if (out.sent || out.failed) logger.info?.(`[nhắc lịch] ngày ${tomorrow}: gửi ${out.sent}, lỗi ${out.failed}`);
    return out;
  }

  /** "SENDING" quá 30 phút (máy chủ tắt giữa chừng) -> coi như lỗi, không gửi lại tránh trùng. */
  async function cleanupStuck() {
    await db.query(`UPDATE appointments SET remind_status = 'FAILED', remind_error = 'Máy chủ dừng khi đang gửi'
                     WHERE remind_status = 'SENDING' AND reminded_at < now() - interval '30 minutes'`);
  }

  return { tick, cleanupStuck, sendOne };
}

module.exports = { createAppointmentReminder };
