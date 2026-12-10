'use strict';
/**
 * Thông báo Telegram để Nhà trường kiểm soát hệ thống:
 *
 *  1. CẢNH BÁO – gửi NGAY (vài giây): đăng nhập sai / bị khóa / bị chặn từ Telegram, đăng nhập từ IP mới, thay đổi tài khoản
 *     và quyền, mật khẩu, liên kết Telegram, khóa AI, tham số cấu hình, xuất dữ liệu, dò bí mật qua khung chat.
 *     (Lỗi máy chủ 500 và sự cố CSDL/AI do healthMonitor gửi ngay, không qua đây.)
 *  2. BÁO CÁO ĐỊNH KỲ – mỗi NOTIFY_DIGEST_MINUTES (mặc định 30 phút): tình trạng hệ thống, số câu hỏi, lịch hẹn, AI, và
 *     các thay đổi thường (đăng nhập bình thường, sửa nội dung, kho tri thức). Không có gì thay đổi vẫn gửi để biết hệ thống còn sống.
 *
 * Đọc từ audit_logs (mọi chức năng đều ghi nhật ký) nên không sót thao tác, không báo thao tác bị hủy (rollback);
 * con trỏ + thời điểm báo cáo lưu trong bảng notify_state nên khởi động lại không mất/không gửi trùng.
 * Khóa tư vấn pg_try_advisory_xact_lock bảo đảm chỉ một bản máy chủ gửi tại một thời điểm.
 */
const CURSOR_KEY = 'audit_cursor';
const DIGEST_KEY = 'digest_at';
const BATCH = 300;
const MAX_MSG = 3800;      // Telegram giới hạn 4096 ký tự/tin
const MAX_MESSAGES = 3;
const URGENT_DEBOUNCE_MS = 2000;
const GIVE_UP_MS = 60 * 60_000;

const ROLE = { SUPER_ADMIN: 'Quản trị', LEADER: 'Lãnh đạo', ADMISSION_OFFICE: 'Phòng TS', FACULTY: 'Khoa', ADVISOR: 'Tư vấn' };
const ADMIN_ROLES = new Set(['SUPER_ADMIN', 'LEADER']);

const LABEL = {
  LOGIN_SUCCESS: 'đăng nhập', LOGIN_FAILED: 'đăng nhập sai', LOGIN_LOCKED: 'BỊ KHÓA do đăng nhập sai nhiều lần', LOGIN_DENIED: 'bấm "KHÔNG PHẢI TÔI" – đã chặn đăng nhập và khóa tài khoản',
  PASSWORD_CHANGE: 'tự đổi mật khẩu', TELEGRAM_LINK: 'liên kết Telegram', TELEGRAM_UNLINK: 'HỦY liên kết Telegram', DEVICES_FORGET: 'quên các máy đã nhớ',
  TWOFA_ENABLE: 'bật xác thực 2 lớp', TWOFA_DISABLE: 'TẮT xác thực 2 lớp', TWOFA_RECOVERY_REGENERATE: 'tạo lại mã dự phòng',
  STAFF_CREATE: 'tạo tài khoản', STAFF_UPDATE: 'sửa tài khoản', STAFF_DELETE: 'XÓA tài khoản', STAFF_RESET_PASSWORD: 'cấp mật khẩu tạm cho',
  STAFF_SET_PASSWORD: 'đặt mật khẩu cho', STAFF_UNLOCK: 'gỡ khóa', STAFF_LOGOUT_ALL: 'đăng xuất mọi thiết bị của', STAFF_RESET_2FA: 'GỠ liên kết Telegram của',
  STAFF_EXPORT: 'xuất danh sách tài khoản', STAFF_EXPORT_PASSWORDS: 'XUẤT MẬT KHẨU TẠM',
  AI_KEY_ADD: 'thêm khóa AI', AI_KEY_UPDATE: 'sửa khóa AI', AI_KEY_DELETE: 'xóa khóa AI', AI_CACHE_CLEAR: 'xóa bộ nhớ đệm AI',
  CONFIG_UPDATE: 'sửa tham số', SESSION_HIJACK: 'PHIÊN BỊ DÙNG Ở TRÌNH DUYỆT KHÁC – đã hủy phiên', AUDIT_TAMPER: 'NHẬT KÝ THAO TÁC BỊ SỬA/XÓA', TELEGRAM_LOGOUT_ALL: 'đăng xuất mọi nơi từ Telegram', ZALO_TOKEN_SET: 'nhập mã kết nối Zalo OA mới', ZALO_TEST: 'gửi thử mã qua Zalo', ALERT_TEST: 'gửi thử cảnh báo',
  KB_UPLOAD: 'tải tài liệu', KB_PUBLISHED: 'công bố tài liệu', KB_ARCHIVED: 'lưu trữ tài liệu', KB_READY: 'đưa tài liệu về chờ duyệt', KB_REPROCESS: 'xử lý lại tài liệu', KB_RELEARN: 'cho trợ lý học lại kho',
  APPOINTMENT_EXPORT: 'xuất danh sách lịch hẹn', ANALYTICS_EXPORT: 'xuất báo cáo Excel', AUDIT_EXPORT: 'xuất nhật ký thao tác',
  MAJOR_CREATE: 'thêm ngành', MAJOR_UPDATE: 'sửa ngành', MAJOR_DELETE: 'xóa ngành', LEVEL_CREATE: 'thêm hệ tuyển sinh', LEVEL_UPDATE: 'sửa hệ tuyển sinh', LEVEL_DELETE: 'xóa hệ tuyển sinh',
  FEE_CREATE: 'thêm khoản kinh phí', FEE_UPDATE: 'sửa khoản kinh phí', FEE_DELETE: 'xóa khoản kinh phí',
  FAQ_CREATE: 'thêm hỏi đáp', FAQ_UPDATE: 'sửa hỏi đáp', FAQ_APPROVED: 'duyệt hỏi đáp', FAQ_ARCHIVED: 'lưu trữ hỏi đáp', FAQ_DRAFT: 'chuyển hỏi đáp về nháp', HANDOFF_PROMOTE_FAQ: 'đưa câu trả lời vào hỏi đáp',
  ADMISSION_ITEM_CREATE: 'thêm mục tuyển sinh', ADMISSION_ITEM_UPDATE: 'sửa mục tuyển sinh', ADMISSION_ITEM_DELETE: 'xóa mục tuyển sinh',
  CONTACT_CARD_CREATE: 'thêm thẻ tư vấn', CONTACT_CARD_UPDATE: 'sửa thẻ tư vấn', CONTACT_CARD_DELETE: 'xóa thẻ tư vấn', CONTACT_CARD_PHOTO: 'đổi ảnh thẻ tư vấn', CONTACT_CARD_PHOTO_DELETE: 'xóa ảnh thẻ tư vấn', CONTACT_CARD_REORDER: 'sắp xếp đội ngũ tư vấn',
  RECOMMEND_QUESTION_CREATE: 'thêm câu hỏi gợi ý ngành', RECOMMEND_QUESTION_UPDATE: 'sửa câu hỏi gợi ý ngành', RECOMMEND_QUESTION_DELETE: 'xóa câu hỏi gợi ý ngành',
  RECOMMEND_PRIORITY_ON: 'bật ưu tiên gợi ý ngành', RECOMMEND_PRIORITY_OFF: 'tắt ưu tiên gợi ý ngành',
  SLOT_UPDATE: 'sửa khung giờ hẹn', HOLIDAY_SET: 'đặt ngày nghỉ', HOLIDAY_REMOVE: 'bỏ ngày nghỉ', DAY_LIMIT_SET: 'đặt giới hạn hồ sơ ngày', DAY_LIMIT_REMOVE: 'bỏ giới hạn hồ sơ ngày',
};

/** Cảnh báo bảo mật: gửi ngay. */
const URGENT = new Set(['LOGIN_FAILED', 'LOGIN_LOCKED', 'LOGIN_DENIED', 'CHAT_SECRET_PROBE', 'PASSWORD_CHANGE', 'TELEGRAM_LINK', 'TELEGRAM_UNLINK',
  'TWOFA_ENABLE', 'TWOFA_DISABLE', 'TWOFA_RECOVERY_REGENERATE', 'DEVICES_FORGET',
  'STAFF_CREATE', 'STAFF_UPDATE', 'STAFF_DELETE', 'STAFF_RESET_PASSWORD', 'STAFF_SET_PASSWORD', 'STAFF_UNLOCK', 'STAFF_LOGOUT_ALL', 'STAFF_RESET_2FA',
  'STAFF_EXPORT', 'STAFF_EXPORT_PASSWORDS', 'APPOINTMENT_EXPORT', 'REGISTRATION_EXPORT', 'ANALYTICS_EXPORT', 'AUDIT_EXPORT',
  'AI_KEY_ADD', 'AI_KEY_UPDATE', 'AI_KEY_DELETE', 'CONFIG_UPDATE', 'SESSION_HIJACK', 'AUDIT_TAMPER', 'TELEGRAM_LOGOUT_ALL', 'ZALO_TOKEN_SET']);
/** Thí sinh gửi câu hỏi chờ cán bộ: báo ngay (tin riêng, không phải cảnh báo) nếu NOTIFY_HANDOFFS bật. */
const HANDOFF_NEW = 'HANDOFF_CREATED';
const KNOWLEDGE = new Set(['KB_PUBLISHED', 'KB_ARCHIVED', 'KB_READY', 'KB_RELEARN', 'AI_CACHE_CLEAR', 'KB_UPLOAD', 'KB_REPROCESS']);
const CONTENT_PREFIX = /^(MAJOR|LEVEL|FEE|FAQ|ADMISSION_ITEM|CONTACT_CARD|RECOMMEND|SLOT|HOLIDAY|DAY_LIMIT|HANDOFF_PROMOTE_FAQ)/;

/** true nếu dòng nhật ký là cảnh báo cần gửi ngay. */
const isUrgent = (r) => URGENT.has(r.action) || r.action === HANDOFF_NEW || (r.action === 'LOGIN_SUCCESS' && Boolean(r.payload?.newIp));

const hhmm = (d) => new Date(d).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const cut = (s, n = 60) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const who = (r) => (r.actor_name ? `${r.actor_name} (${r.actor_username}${r.actor_role ? `, ${ROLE[r.actor_role] || r.actor_role}` : ''})` : 'Hệ thống');

function createChangeNotifier({ db, configService, healthMonitor, logger = console, now = () => Date.now(), stats = null, auditSeal = null }) {
  let failingSince = null;
  let urgentTimer = null;
  const getCfg = (k, d) => { try { return configService.get(k); } catch { return d; } };
  const site = () => (getCfg('PUBLIC_BASE_URL', null) || process.env.PUBLIC_BASE_URL || 'HHT Tuyển sinh').replace(/^https?:\/\//, '');

  async function getState(c, key) {
    const { rows } = await c.query('SELECT value FROM notify_state WHERE key = ?', [key]);
    return rows[0] ? rows[0].value : null;
  }
  const setState = (c, key, value) => c.query(
    `INSERT INTO notify_state (key, value, updated_at) VALUES (?, ?, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, String(value)],
  );

  function detail(r) {
    const p = r.payload || {};
    const target = r.target_name ? `${r.target_name} (${r.target_username})` : (p.username ? p.username : '');
    switch (r.action) {
      case 'LOGIN_SUCCESS': {
        const m = { TELEGRAM_CODE: ' · nhập mã Telegram', TELEGRAM_APPROVE: ' · duyệt trên Telegram', TRUSTED_DEVICE: ' · máy đã nhớ', RECOVERY_CODE: ' · DÙNG MÃ DỰ PHÒNG' }[p.method] || '';
        return `${m}${p.device ? ` · ${p.device}` : ''}${p.newIp ? ' · ⚠️ IP MỚI' : ''}`;
      }
      case 'LOGIN_LOCKED': return ` (khóa ${p.lockedMinutes || '?'} phút${p.reason === 'WRONG_2FA_CODE' ? ', sai mã xác nhận' : ''})`;
      case 'LOGIN_DENIED': return `${p.device ? ` · thiết bị lạ: ${p.device}` : ''}`;
      case 'TELEGRAM_LINK': return p.telegram ? ` ${p.telegram}` : '';
      case 'CONFIG_UPDATE': return ` ${r.target_id}: "${cut(p.from, 40)}" → "${cut(p.to, 40)}"`;
      case 'STAFF_CREATE': return ` ${p.username} – ${ROLE[p.role] || p.role}${p.faculty ? ` khoa ${p.faculty}` : ''}`;
      case 'STAFF_UPDATE': return ` ${target}${p.role ? ` → ${ROLE[p.role] || p.role}` : ''}${p.isActive === false ? ' · VÔ HIỆU HÓA' : p.isActive === true ? ' · kích hoạt' : ''}`;
      case 'STAFF_DELETE': return ` ${p.fullName || ''} (${p.username || r.target_id})`;
      case 'AI_KEY_ADD': case 'AI_KEY_DELETE': return ` ${p.label || ''} ${p.hint || ''}`.trimEnd();
      case 'APPOINTMENT_EXPORT': case 'ANALYTICS_EXPORT': return p.from || p.to ? ` (${p.from || '…'} → ${p.to || '…'})` : '';
      case 'AUDIT_EXPORT': return ` (${p.rows ?? '?'} dòng)`;
      case 'SESSION_HIJACK': return ` (đăng nhập ở ${p.loginDevice || '?'}${p.loginIp ? `, IP ${p.loginIp}` : ''} – bị dùng ở ${p.usedDevice || '?'}). Nên đổi mật khẩu`;
      case 'AUDIT_TAMPER': return `: ${(p.problems || []).slice(0, 3).join('; ')}`;
      case 'TELEGRAM_LOGOUT_ALL': return ` (${p.sessions ?? 0} phiên, ${p.devices ?? 0} máy đã nhớ)`;
      default:
        if (r.target_type === 'STAFF' && target && !String(r.action).startsWith('LOGIN') && String(r.actor_id) !== String(r.target_id)) return ` ${target}`;
        if (r.target_type === 'KB_DOCUMENT') return ` #${r.target_id}${r.kb_title ? ` "${cut(r.kb_title, 50)}"` : ''}`;
        return r.target_id && r.target_type !== 'STAFF' ? ` #${cut(r.target_id, 30)}` : '';
    }
  }

  const line = (r) => `${hhmm(r.created_at)} · ${who(r)} ${LABEL[r.action] || r.action}${detail(r)}${r.ip ? ` · IP ${r.ip}` : ''}`;

  /** Gom đăng nhập sai và dò bí mật theo IP/tài khoản để 20 lần thử chỉ thành 1 dòng. */
  function aggregate(rows) {
    const out = [];
    const fails = new Map();
    for (const r of rows.filter((x) => x.action === 'LOGIN_FAILED')) {
      const unknown = r.payload?.reason === 'UNKNOWN_USER';
      const k = unknown ? `u|${r.ip}` : `k|${r.actor_id}|${r.ip}`;
      const g = fails.get(k) || { n: 0, r, names: new Set(), last: r.created_at, codes: 0 };
      g.n += 1; g.last = r.created_at;
      if (unknown) g.names.add(cut(r.target_id, 20));
      if (r.payload?.reason === 'WRONG_2FA_CODE') g.codes += 1;
      fails.set(k, g);
    }
    for (const g of fails.values()) {
      if (g.names.size) out.push(`${hhmm(g.last)} · ${g.n} lần đăng nhập bằng tên KHÔNG TỒN TẠI (${[...g.names].slice(0, 5).join(', ')}) · IP ${g.r.ip || '?'}`);
      else out.push(`${hhmm(g.last)} · ${g.n} lần đăng nhập sai${g.codes ? ` (${g.codes} lần sai mã xác nhận)` : ''} – tài khoản ${who(g.r)} · IP ${g.r.ip || '?'}`);
    }
    for (const r of rows.filter((x) => x.action === 'CHAT_SECRET_PROBE')) {
      const extra = r.payload?.repeatsSinceLast ? ` (+${r.payload.repeatsSinceLast} lần trước đó)` : '';
      out.push(`${hhmm(r.created_at)} · Dò bí mật qua khung chat: "${cut(r.payload?.sample, 80)}"${extra} · IP ${r.ip || '?'}`);
    }
    return out;
  }

  /** Ghép tiêu đề + các mục thành ≤ 3 tin Telegram. */
  function pack(header, sections) {
    const messages = [];
    let cur = header;
    let skipped = 0;
    for (const [title, lines] of sections) {
      if (!lines.length) continue;
      const pieces = [title ? `\n\n${title}` : '\n', ...lines.map((l) => `\n• ${l}`)];
      for (const piece of pieces) {
        if (cur.length + piece.length > MAX_MSG) {
          if (messages.length + 1 >= MAX_MESSAGES) { skipped += 1; continue; }
          messages.push(cur); cur = `${header.split('\n')[0]} (tiếp)`;
        }
        cur += piece;
      }
    }
    if (skipped) cur += `\n\n…và ${skipped} mục khác – xem đầy đủ ở Trang quản trị › Nhật ký thao tác.`;
    messages.push(cur);
    return messages;
  }

  /** Tin cảnh báo tức thời cho các dòng urgent. */
  function buildHandoffs(rows) {
    if (!rows.length || !getCfg('NOTIFY_HANDOFFS', true)) return [];
    const base = (getCfg('PUBLIC_BASE_URL', null) || process.env.PUBLIC_BASE_URL || '').replace(/\/$/, '');
    const items = rows.map((r) => `${hhmm(r.created_at)} · #${r.target_id}: "${cut(r.payload?.question, 160)}"${r.payload?.contact ? ` · liên hệ qua ${r.payload.contact}` : ''}`);
    return pack(`📨 ${rows.length} câu hỏi mới của thí sinh chờ cán bộ trả lời${base ? `\n${base}/admin.html#handoff` : ''}`, [['', items]]);
  }

  function buildUrgent(allRows) {
    const handoffs = allRows.filter((r) => r.action === HANDOFF_NEW);
    const rows = allRows.filter((r) => r.action !== HANDOFF_NEW);
    const agg = rows.filter((r) => r.action === 'LOGIN_FAILED' || r.action === 'CHAT_SECRET_PROBE');
    const denied = rows.filter((r) => r.action === 'LOGIN_DENIED' || r.action === 'LOGIN_LOCKED');
    const newIp = rows.filter((r) => r.action === 'LOGIN_SUCCESS');
    const exports = rows.filter((r) => /EXPORT/.test(r.action));
    const rest = rows.filter((r) => !agg.includes(r) && !denied.includes(r) && !newIp.includes(r) && !exports.includes(r));
    const sections = [
      ['🚫 Bị chặn / bị khóa', denied.map(line)],
      ['🚨 Đăng nhập sai / dò quét', aggregate(agg)],
      ['⚠️ Đăng nhập từ IP mới', newIp.map(line)],
      ['🔐 Tài khoản, quyền & cấu hình', rest.map(line)],
      ['📤 Xuất dữ liệu', exports.map(line)],
    ].filter(([, l]) => l.length);
    return [...(sections.length ? pack(`🚨 CẢNH BÁO – ${site()}`, sections) : []), ...buildHandoffs(handoffs)];
  }

  async function digestStats(fromIso, toIso) {
    if (stats) return stats(fromIso, toIso);
    const q = async (sql) => { try { return (await db.query(sql, [fromIso, toIso])).rows[0]; } catch { return {}; } };
    const chat = await q(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE source = 'FALLBACK')::int AS miss FROM chat_messages WHERE role = 'ASSISTANT' AND created_at > ? AND created_at <= ?`);
    const appt = await q('SELECT COUNT(*)::int AS n FROM appointments WHERE created_at > ? AND created_at <= ?');
    const ai = await q(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE NOT ok)::int AS err FROM ai_calls WHERE task <> 'TEST' AND created_at > ? AND created_at <= ?`);
    const alerts = await q(`SELECT COUNT(*)::int AS n FROM audit_logs WHERE created_at > ? AND created_at <= ? AND (action = ANY('{${[...URGENT].join(',')}}') OR (action = 'LOGIN_SUCCESS' AND payload->>'newIp' = 'true'))`);
    const ho = await q(`SELECT COUNT(*) FILTER (WHERE status IN ('NEW','ASSIGNED'))::int AS open,
                               COUNT(*) FILTER (WHERE status = 'NEW' AND created_at < now() - interval '24 hours')::int AS overdue
                          FROM handoff_requests WHERE ?::text IS NOT NULL AND ?::text IS NOT NULL`);
    return { questions: chat.n || 0, fallback: chat.miss || 0, appointments: appt.n || 0, aiCalls: ai.n || 0, aiErrors: ai.err || 0, alerts: alerts.n || 0,
      handoffOpen: ho.open || 0, handoffOverdue: ho.overdue || 0 };
  }

  async function buildDigest(rows, fromMs, toMs) {
    const health = await healthMonitor.check().catch(() => ({ status: 'unknown', problems: [], checks: {}, uptimeSeconds: 0 }));
    const s = await digestStats(new Date(fromMs).toISOString(), new Date(toMs).toISOString());
    const mode = getCfg('NOTIFY_LOGINS', 'ALL');
    const logins = rows.filter((r) => r.action === 'LOGIN_SUCCESS' && !r.payload?.newIp && mode !== 'OFF' && (mode === 'ALL' || ADMIN_ROLES.has(r.actor_role)));
    const knowledge = rows.filter((r) => KNOWLEDGE.has(r.action));
    const content = getCfg('NOTIFY_CONTENT_CHANGES', true) ? rows.filter((r) => CONTENT_PREFIX.test(r.action)) : [];
    const icon = { ok: '✅', warn: '🟡', down: '🔴' }[health.status] || '⚪';
    const state = { ok: 'hoạt động bình thường', warn: 'đang có cảnh báo', down: 'ĐANG CÓ SỰ CỐ' }[health.status] || 'không rõ';
    const up = health.uptimeSeconds || 0;
    const answered = s.questions ? Math.round(((s.questions - s.fallback) / s.questions) * 100) : null;
    const lines = [
      `Thí sinh hỏi ${s.questions} câu${answered !== null ? ` (trả lời được ${answered}%)` : ''} · ${s.appointments} lịch hẹn mới`,
      `AI: ${s.aiCalls} lượt, ${s.aiErrors} lỗi · CSDL ${health.checks?.db?.latencyMs ?? '?'} ms · máy chủ chạy ${Math.floor(up / 3600)} giờ ${Math.floor((up % 3600) / 60)} phút`,
      `Cảnh báo đã gửi trong kỳ: ${s.alerts}`,
      ...(s.handoffOpen ? [`📨 Câu hỏi chờ cán bộ: ${s.handoffOpen}${s.handoffOverdue ? ` – ⏰ ${s.handoffOverdue} câu QUÁ 24 GIỜ chưa ai nhận` : ''}`] : []),
      ...(health.problems || []).map((p) => `⚠️ ${p}`),
    ];
    if (auditSeal) {
      await auditSeal.seal().catch(() => 0);
      const a = await auditSeal.anchor().catch(() => null);
      // Mốc niêm phong: lưu tin Telegram này là có bằng chứng bên ngoài để đối chiếu nhật ký về sau.
      if (a) lines.push(`🔏 Niêm phong nhật ký: #${a.seq} · ${a.hash.slice(0, 12)}`);
    }
    const header = `${icon} ${site()} – báo cáo ${hhmm(fromMs)}–${hhmm(toMs)}: ${state}`;
    return pack(header, [
      ['', lines],
      ['👤 Đăng nhập', logins.map(line)],
      ['🧠 Kho tri thức của trợ lý', knowledge.map(line)],
      ['✏️ Thay đổi nội dung', content.map(line)],
      [logins.length || knowledge.length || content.length ? '' : 'Không có thay đổi nào trong kỳ.', []],
    ]);
  }

  const SELECT_ROWS = `SELECT a.id, a.actor_id, a.action, a.target_type, a.target_id, a.payload, a.ip, a.created_at,
              s.full_name AS actor_name, s.username AS actor_username, s.role AS actor_role,
              t.full_name AS target_name, t.username AS target_username, d.title AS kb_title
         FROM audit_logs a
         LEFT JOIN staff s ON s.id = a.actor_id
         LEFT JOIN staff t ON a.target_type = 'STAFF' AND t.id = CASE WHEN a.target_id ~ '^[0-9]{1,18}$' THEN a.target_id::bigint END
         LEFT JOIN kb_documents d ON a.target_type = 'KB_DOCUMENT' AND d.id = CASE WHEN a.target_id ~ '^[0-9]{1,18}$' THEN a.target_id::bigint END`;

  async function send(messages) {
    for (const m of messages) {
      const results = await healthMonitor.notify(m);
      if (results.length && results.every((x) => !x.ok)) return false;
    }
    return true;
  }

  /**
   * Một lượt (scheduler 60 giây/lần, hoặc ngay sau khi có cảnh báo): gửi cảnh báo mới; tới kỳ thì gửi báo cáo.
   * urgentOnly: chỉ xử lý cảnh báo (gọi từ sự kiện ghi nhật ký).
   */
  async function tick({ urgentOnly = false } = {}) {
    const enabled = getCfg('NOTIFY_CHANGES_ENABLED', true) && healthMonitor?.channels().length > 0;
    return db.withTransaction(async (c) => {
      const { rows: lk } = await c.query("SELECT pg_try_advisory_xact_lock(hashtext('hht-notify')) AS ok");
      if (!lk[0].ok) return { busy: true };
      const out = { urgentSent: 0, digestSent: 0, processed: 0 };

      // 1) Cảnh báo tức thời
      let cursor = await getState(c, CURSOR_KEY);
      if (cursor === null) {
        const { rows } = await c.query('SELECT COALESCE(MAX(id), 0) AS m FROM audit_logs');
        await setState(c, CURSOR_KEY, rows[0].m);
        cursor = String(rows[0].m);
      } else {
        const { rows } = await c.query(`${SELECT_ROWS} WHERE a.id > ? ORDER BY a.id LIMIT ?`, [cursor, BATCH]);
        if (rows.length) {
          const lastId = rows.at(-1).id;
          out.processed = rows.length;
          const messages = enabled ? buildUrgent(rows.filter(isUrgent)) : [];
          const ok = messages.length ? await send(messages) : true;
          if (ok || (failingSince && now() - failingSince > GIVE_UP_MS)) {
            failingSince = null;
            await setState(c, CURSOR_KEY, lastId);
            out.urgentSent = ok ? messages.length : 0;
          } else {
            failingSince ||= now();
            logger.warn('[notify] gửi cảnh báo lỗi, sẽ thử lại lượt sau');
            out.failed = true;
          }
        }
      }
      if (urgentOnly) return out;

      // 2) Báo cáo định kỳ
      const every = Math.max(10, Number(getCfg('NOTIFY_DIGEST_MINUTES', 30)) || 30) * 60_000;
      const last = await getState(c, DIGEST_KEY);
      const t = now();
      if (last === null) { await setState(c, DIGEST_KEY, t); return out; } // lần đầu: kỳ báo cáo bắt đầu từ bây giờ
      if (t - Number(last) < every) return out;
      if (!enabled) { await setState(c, DIGEST_KEY, t); return out; }
      const { rows } = await c.query(`${SELECT_ROWS} WHERE a.created_at > to_timestamp(? / 1000.0) AND a.created_at <= to_timestamp(? / 1000.0) AND NOT (a.action = ANY(?)) ORDER BY a.id LIMIT 500`,
        [Number(last), t, [...URGENT]]);
      const messages = await buildDigest(rows, Number(last), t);
      if (await send(messages)) {
        await setState(c, DIGEST_KEY, t);
        out.digestSent = messages.length;
        if (auditSeal) {
          const a = await auditSeal.anchor().catch(() => null);
          if (a?.seq) await setState(c, 'audit_anchor', JSON.stringify({ seq: a.seq, hash: a.hash.slice(0, 12), at: t }));
        }
      }
      return out;
    });
  }

  /** Nghe sự kiện ghi nhật ký: cảnh báo -> gửi sau 2 giây (gom các thao tác liên tiếp, chờ giao dịch ghi xong). */
  function listen(auditEvents) {
    auditEvents.on('insert', ({ action, payload }) => {
      if (!isUrgent({ action, payload })) return;
      if (urgentTimer) return;
      urgentTimer = setTimeout(() => {
        urgentTimer = null;
        tick({ urgentOnly: true }).catch((err) => logger.warn('[notify] gửi cảnh báo lỗi:', err.message));
      }, URGENT_DEBOUNCE_MS);
      urgentTimer.unref?.();
    });
  }

  return { tick, listen, buildUrgent, buildDigest, isUrgent };
}

module.exports = { createChangeNotifier };
