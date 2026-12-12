'use strict';
/**
 * Báo cáo tuần gửi Lãnh đạo / Phòng Tuyển sinh qua kênh cảnh báo (Telegram, webhook): sáng thứ Hai,
 * số liệu tuần trước (thứ Hai – Chủ nhật) so với tuần liền trước, kèm việc cần chỉ đạo.
 * Không có dữ liệu cá nhân – chỉ con số tổng hợp.
 */
const { vnClock, addDays } = require('../utils/time');

const SOURCE = { direct: 'Vào thẳng', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
const ROWS = [
  ['registered', 'Đăng ký xét tuyển'], ['booked', 'Lịch hẹn mới'], ['attended', 'Đến nộp hồ sơ'], ['consults', 'Yêu cầu tư vấn'],
  ['surveys', 'Khảo sát gợi ý ngành'], ['sessions', 'Lượt hỏi trợ lý'],
];
const vnDate = (iso) => iso.split('-').reverse().join('/');

function createWeeklyReport({ analyticsService, healthMonitor, configService, db, logger = console }) {
  /** Nội dung tin (dùng chung cho gửi thật và nút "Xem trước"). */
  async function compose(now = new Date()) {
    const today = vnClock(now).date;
    const dow = vnClock(now).isoWeekday; // 1 = thứ Hai
    const to = addDays(today, -dow); // Chủ nhật tuần trước
    const from = addDays(to, -6);
    const r = await analyticsService.leaderReport({ from, to });
    const arrow = (k) => {
      const x = r.kpis[k]; if (!x) return '';
      if (x.change === null) return ' (mới)';
      return x.change > 0 ? ` (▲${x.change}%)` : x.change < 0 ? ` (▼${Math.abs(x.change)}%)` : ' (=)';
    };
    const { rows: pend } = await db.query(`SELECT COUNT(*)::int AS n FROM online_registrations WHERE status = 'NEW'`).catch(() => ({ rows: [{ n: 0 }] }));
    const lines = [
      `📊 Báo cáo tuần tuyển sinh HHT: ${vnDate(from)} – ${vnDate(to)}`,
      ...ROWS.map(([k, label]) => `• ${label}: ${r.kpis[k]?.value ?? 0}${arrow(k)}`),
      '',
      'Cần chỉ đạo:',
      `• Đăng ký xét tuyển chưa gọi xác nhận: ${pend[0].n}`,
      `• Câu hỏi chờ cán bộ: ${r.handoff?.backlog ?? 0} (quá 24 giờ: ${r.handoff?.overdue ?? 0}, chưa phân công: ${r.handoff?.unassigned ?? 0})`,
    ];
    const src = (r.sources || []).slice(0, 4);
    if (src.length) lines.push('', `Nguồn thí sinh: ${src.map((s) => `${s.label || SOURCE[s.source] || s.source} ${s.total}`).join(' · ')}`);
    const top = (r.majors || []).filter((m) => m.booked_period).sort((a, b) => b.booked_period - a.booked_period).slice(0, 3);
    if (top.length) lines.push(`Ngành nhiều lịch hẹn nhất: ${top.map((m) => `${m.name} (${m.booked_period})`).join(', ')}`);
    lines.push('', 'Xem chi tiết: Trang quản trị › Báo cáo lãnh đạo.');
    return { from, to, text: lines.join('\n') };
  }

  /** Việc WEEKLY_REPORT chạy hằng ngày lúc 7h; chỉ gửi vào thứ Hai và khi đã bật. */
  async function run(now = new Date()) {
    if (configService.getOr('WEEKLY_REPORT_ENABLED', true) !== true) return { skipped: 'disabled' };
    if (vnClock(now).isoWeekday !== 1) return { skipped: 'not-monday' };
    if (!healthMonitor.channels().length) return { skipped: 'no-channel' };
    const msg = await compose(now);
    const results = await healthMonitor.notify(msg.text);
    logger.info?.(`[weekly] đã gửi báo cáo tuần ${msg.from} – ${msg.to}`);
    return { sent: true, from: msg.from, to: msg.to, results };
  }

  return { compose, run };
}

module.exports = { createWeeklyReport };
