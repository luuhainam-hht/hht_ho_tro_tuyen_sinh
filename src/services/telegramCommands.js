'use strict';
/**
 * Lệnh điều hành qua bot Telegram.
 *
 *   Nhóm/chat nhận thông báo (ALERT_TELEGRAM_CHAT_ID) và chat riêng của Quản trị/Lãnh đạo/Phòng TS đã liên kết:
 *     /tinhtrang  – máy chủ, CSDL, AI đang thế nào
 *     /thongke    – số liệu hôm nay: câu hỏi, tỉ lệ trả lời được, lịch hẹn, AI
 *     /cho        – câu hỏi thí sinh đang chờ cán bộ (đã che SĐT/email)
 *   Chat riêng của mọi cán bộ đã liên kết:
 *     /phien      – các phiên đăng nhập đang mở của mình
 *     /dangxuat   – ĐĂNG XUẤT MỌI NƠI + quên mọi máy đã nhớ (khi nghi lộ mật khẩu / mất máy)
 *   /lenh, /help – danh sách lệnh dùng được ở chat hiện tại.
 *
 * Bot không bao giờ trả dữ liệu cá nhân của thí sinh, mật khẩu, khóa API. Chat lạ không được trả lời gì ngoài
 * hướng dẫn liên kết (chat riêng) – trong nhóm lạ bot im lặng.
 */
const { maskPii } = require('./piiFilter');
const sessionRepository = require('../repositories/sessionRepository');
const auditRepository = require('../repositories/auditRepository');

const OPS_ROLES = new Set(['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE']);
const vnTime = (d) => new Date(d).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
const ago = (d) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60000));
  return m < 60 ? `${m} phút` : m < 1440 ? `${Math.floor(m / 60)} giờ` : `${Math.floor(m / 1440)} ngày`;
};

function deviceOf(ua) {
  const s = String(ua || '');
  const b = /Edg\//.test(s) ? 'Edge' : /CocCoc|coc_coc/i.test(s) ? 'Cốc Cốc' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Trình duyệt';
  const o = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iPhone/iPad' : /Mac OS/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '?';
  return `${b}/${o}`;
}

function createTelegramCommands({ db, env, healthMonitor, logger = console }) {
  const opsChats = () => new Set(String(env.ALERT_TELEGRAM_CHAT_ID || '').split(/[,;\s]+/).filter(Boolean).map(String));

  async function staffByChat(chatId) {
    const { rows } = await db.query('SELECT id, username, full_name, role, is_active FROM staff WHERE telegram_chat_id = ?', [chatId]);
    return rows[0]?.is_active ? rows[0] : null;
  }

  async function status() {
    const h = await healthMonitor.check();
    const icon = { ok: '✅', warn: '🟡', down: '🔴' }[h.status] || '⚪';
    const up = h.uptimeSeconds || 0;
    return [
      `${icon} Tình trạng: ${{ ok: 'hoạt động bình thường', warn: 'có cảnh báo', down: 'ĐANG CÓ SỰ CỐ' }[h.status] || h.status}`,
      `CSDL: ${h.checks?.db?.down ? 'LỖI' : `${h.checks?.db?.latencyMs ?? '?'} ms`} · máy chủ chạy ${Math.floor(up / 3600)} giờ ${Math.floor((up % 3600) / 60)} phút`,
      ...(h.problems || []).map((p) => `⚠️ ${p}`),
    ].join('\n');
  }

  async function today() {
    const day = "(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date";
    const since = `(${day})::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'`;
    const one = async (sql) => (await db.query(sql)).rows[0] || {};
    const [chat, appt, ai, ho, vis, rem] = await Promise.all([
      one(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE source = 'FALLBACK')::int AS miss FROM chat_messages WHERE role = 'ASSISTANT' AND created_at >= ${since}`),
      one(`SELECT COUNT(*)::int AS made, (SELECT COUNT(*)::int FROM appointments a JOIN appointment_slots s ON s.id = a.slot_id WHERE s.slot_date = ${day} AND a.status IN ('BOOKED','CHECKED_IN','COMPLETED')) AS todays FROM appointments WHERE created_at >= ${since}`).catch(() => ({})),
      one(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE NOT ok)::int AS err FROM ai_calls WHERE task <> 'TEST' AND created_at >= ${since}`),
      one(`SELECT COUNT(*)::int AS n FROM handoff_requests WHERE created_at >= ${since}`),
      one(`SELECT COUNT(DISTINCT session_id)::int AS n FROM chat_messages WHERE created_at >= ${since}`),
      one(`SELECT COUNT(*) FILTER (WHERE remind_status = 'SENT')::int AS sent, COUNT(*) FILTER (WHERE remind_status = 'FAILED')::int AS failed
             FROM appointments WHERE reminded_at >= ${since}`).catch(() => ({})),
    ]);
    const rate = chat.n ? Math.round(((chat.n - chat.miss) / chat.n) * 100) : null;
    return [
      `📊 Hôm nay (${new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })})`,
      `💬 ${vis.n || 0} cuộc trò chuyện · ${chat.n || 0} câu trả lời${rate !== null ? ` (trả lời được ${rate}%)` : ''}`,
      `📨 ${ho.n || 0} câu hỏi chuyển cán bộ`,
      `📅 ${appt.made ?? '?'} lịch hẹn mới đặt · ${appt.todays ?? '?'} lịch hẹn của hôm nay`,
      `🤖 AI: ${ai.n || 0} lượt gọi, ${ai.err || 0} lỗi`,
      ...(rem.sent || rem.failed ? [`🔔 Nhắc lịch ngày mai: ${rem.sent || 0} đã gửi${rem.failed ? `, ${rem.failed} lỗi` : ''}`] : []),
    ].join('\n');
  }

  async function pending() {
    const { rows } = await db.query(
      `SELECT id, question, status, created_at FROM handoff_requests WHERE status IN ('NEW','ASSIGNED') ORDER BY created_at LIMIT 8`,
    );
    const { rows: c } = await db.query("SELECT COUNT(*)::int AS n FROM handoff_requests WHERE status IN ('NEW','ASSIGNED')");
    if (!rows.length) return '✅ Không có câu hỏi nào đang chờ cán bộ.';
    const base = String(env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
    return [`📨 ${c[0].n} câu hỏi đang chờ cán bộ${c[0].n > rows.length ? ` (${rows.length} câu cũ nhất)` : ''}:`,
      ...rows.map((r) => `• #${r.id} · ${r.status === 'NEW' ? 'chưa ai nhận' : 'đã có người nhận'} · ${ago(r.created_at)} trước${r.status === 'NEW' && Date.now() - new Date(r.created_at) > 86_400_000 ? ' ⏰' : ''}\n  "${maskPii(r.question).masked.slice(0, 140)}"`),
      base ? `\nTrả lời tại: ${base}/admin.html` : ''].join('\n');
  }

  async function sessions(staff) {
    const rows = await sessionRepository.listForStaff(db, staff.id);
    if (!rows.length) return 'Bạn không có phiên đăng nhập nào đang mở.';
    return [`🖥 ${rows.length} phiên đang mở của ${staff.username}:`,
      ...rows.map((r) => `• ${deviceOf(r.user_agent)} · IP ${r.ip || '?'} · đăng nhập ${vnTime(r.created_at)} · dùng gần nhất ${ago(r.last_seen_at)} trước`),
      '\nKhông nhận ra phiên nào? Gõ /dangxuat để đăng xuất mọi nơi, rồi đổi mật khẩu.'].join('\n');
  }

  async function logoutAll(staff) {
    const out = await db.withTransaction(async (c) => {
      const s = await sessionRepository.removeAllForStaff(c, staff.id);
      const d = await c.query('DELETE FROM trusted_devices WHERE staff_id = ?', [staff.id]);
      await auditRepository.insert(c, { actorId: staff.id, action: 'TELEGRAM_LOGOUT_ALL', targetType: 'STAFF', targetId: staff.id, payload: { sessions: s.rowCount, devices: d.rowCount } });
      return { sessions: s.rowCount, devices: d.rowCount };
    });
    return `🔒 Đã đăng xuất ${out.sessions} phiên và quên ${out.devices} máy đã nhớ của ${staff.username}.\nLần đăng nhập sau sẽ phải xác nhận lại qua Telegram. Nếu nghi lộ mật khẩu: đăng nhập và đổi mật khẩu ngay.`;
  }

  function help(ops, staff) {
    const lines = ['Lệnh dùng được ở đây:'];
    if (ops) lines.push('/tinhtrang – tình trạng hệ thống', '/thongke – số liệu hôm nay', '/cho – câu hỏi đang chờ cán bộ');
    if (staff) lines.push('/phien – phiên đăng nhập đang mở của bạn', '/dangxuat – đăng xuất mọi nơi (khẩn cấp)');
    lines.push('/chatid – xem chat id');
    return lines.join('\n');
  }

  /** Trả câu trả lời (chuỗi) hoặc null (im lặng). */
  async function handle({ cmd, chatId, chatType }) {
    try {
      const isPrivate = chatType === 'private';
      const staff = isPrivate ? await staffByChat(chatId) : null;
      const ops = opsChats().has(String(chatId)) || Boolean(staff && OPS_ROLES.has(staff.role));
      if (!ops && !staff) {
        return isPrivate ? 'Bot của hệ thống HHT Tuyển sinh. Cán bộ hãy liên kết Telegram ở trang quản trị › Bảo mật tài khoản để dùng lệnh.' : null;
      }
      switch (cmd) {
        case 'tinhtrang': case 'status': return ops ? status() : 'Lệnh này dành cho Quản trị, Lãnh đạo, Phòng Tuyển sinh.';
        case 'thongke': case 'stats': return ops ? today() : 'Lệnh này dành cho Quản trị, Lãnh đạo, Phòng Tuyển sinh.';
        case 'cho': case 'pending': return ops ? pending() : 'Lệnh này dành cho Quản trị, Lãnh đạo, Phòng Tuyển sinh.';
        case 'phien': return staff ? sessions(staff) : 'Lệnh này chỉ dùng trong chat riêng với bot (sau khi liên kết tài khoản).';
        case 'dangxuat': return staff ? logoutAll(staff) : 'Lệnh này chỉ dùng trong chat riêng với bot (sau khi liên kết tài khoản).';
        case 'lenh': case 'help': return help(ops, staff);
        default: return isPrivate ? `Không có lệnh /${cmd}. ${help(ops, staff)}` : null;
      }
    } catch (err) {
      logger.warn?.('[telegram] lệnh lỗi:', err.message);
      return 'Có lỗi khi thực hiện lệnh, thử lại sau.';
    }
  }

  return { handle };
}

module.exports = { createTelegramCommands };
