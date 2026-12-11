/**
 * Nhật ký thao tác dùng chung cho tab "Nhật ký thao tác" (Phòng Tuyển sinh, Lãnh đạo, Khoa, Tư vấn – phạm vi do máy chủ quyết định)
 * và phần nhật ký của tab "Cấu hình & nhật ký" (Quản trị hệ thống). Thời gian luôn dạng "HH:mm dd/mm/yyyy" (giờ Việt Nam).
 * Mỗi dòng mở được "Chi tiết": trường nào đổi từ gì sang gì (ngành, hệ, kinh phí, tham số…).
 */
(function () {
  'use strict';
  const ACTION = {
    CONFIG_UPDATE: 'Sửa tham số', ALERT_TEST: 'Gửi thử cảnh báo', LOGIN_SUCCESS: 'Đăng nhập', LOGIN_FAILED: 'Đăng nhập sai', LOGIN_LOCKED: 'Bị khóa do đăng nhập sai',
    TWOFA_ENABLE: 'Bật xác thực 2 lớp', TWOFA_DISABLE: 'Tắt xác thực 2 lớp', TWOFA_RECOVERY_REGENERATE: 'Tạo lại mã dự phòng', STAFF_RESET_2FA: 'Gỡ liên kết Telegram', TELEGRAM_LINK: 'Liên kết Telegram', TELEGRAM_UNLINK: 'Hủy liên kết Telegram', LOGIN_DENIED: 'Chặn đăng nhập từ Telegram', DEVICES_FORGET: 'Quên máy đã nhớ',
    CHAT_SECRET_PROBE: 'Dò bí mật qua khung chat', ANALYTICS_EXPORT: 'Xuất báo cáo Excel', AUDIT_EXPORT: 'Xuất nhật ký thao tác', KB_PUBLISHED: 'Công bố tài liệu', KB_ARCHIVED: 'Lưu trữ tài liệu', KB_READY: 'Đưa tài liệu về chờ duyệt', STAFF_CREATE: 'Tạo tài khoản', STAFF_UPDATE: 'Sửa tài khoản', STAFF_DELETE: 'Xóa tài khoản', STAFF_RESET_PASSWORD: 'Cấp mật khẩu tạm',
    STAFF_SET_PASSWORD: 'Đặt mật khẩu', STAFF_UNLOCK: 'Gỡ tạm khóa', STAFF_LOGOUT_ALL: 'Đăng xuất mọi thiết bị', PASSWORD_CHANGE: 'Tự đổi mật khẩu',
    HANDOFF_CREATED: 'Thí sinh gửi câu hỏi chờ cán bộ', SESSION_HIJACK: 'Phiên bị dùng ở trình duyệt khác (đã hủy)', AUDIT_TAMPER: 'Phát hiện nhật ký bị sửa/xóa', TELEGRAM_LOGOUT_ALL: 'Đăng xuất mọi nơi từ Telegram', ZALO_TOKEN_SET: 'Nhập mã kết nối Zalo OA', ZALO_APP_SET: 'Sửa cấu hình API Zalo OA', ZALO_TEST: 'Gửi thử mã qua Zalo',
    STAFF_EXPORT: 'Xuất danh sách tài khoản', STAFF_EXPORT_PASSWORDS: 'Xuất mật khẩu tạm',
    AI_KEY_ADD: 'Thêm khóa AI', AI_KEY_UPDATE: 'Sửa khóa AI', AI_KEY_DELETE: 'Xóa khóa AI', AI_CACHE_CLEAR: 'Xóa bộ nhớ đệm AI',
    MAJOR_CREATE: 'Thêm ngành', MAJOR_UPDATE: 'Sửa ngành', MAJOR_DELETE: 'Xóa ngành',
    RECOMMEND_PRIORITY_ON: 'Bật ưu tiên gợi ý ngành', RECOMMEND_PRIORITY_OFF: 'Tắt ưu tiên gợi ý ngành',
    LEVEL_CREATE: 'Thêm hệ tuyển sinh', LEVEL_UPDATE: 'Sửa hệ tuyển sinh', LEVEL_DELETE: 'Xóa hệ tuyển sinh',
    FEE_CREATE: 'Thêm khoản kinh phí', FEE_UPDATE: 'Sửa khoản kinh phí', FEE_DELETE: 'Xóa khoản kinh phí',
    RECOMMEND_QUESTION_CREATE: 'Thêm câu hỏi gợi ý ngành', RECOMMEND_QUESTION_UPDATE: 'Sửa câu hỏi gợi ý ngành', RECOMMEND_QUESTION_DELETE: 'Xóa câu hỏi gợi ý ngành',
    CONTACT_CARD_CREATE: 'Thêm thẻ cán bộ tư vấn', CONTACT_CARD_UPDATE: 'Sửa thẻ cán bộ tư vấn', CONTACT_CARD_DELETE: 'Xóa thẻ cán bộ tư vấn',
    CONTACT_CARD_PHOTO: 'Đổi ảnh cán bộ tư vấn', CONTACT_CARD_PHOTO_DELETE: 'Xóa ảnh cán bộ tư vấn', CONTACT_CARD_REORDER: 'Sắp xếp đội ngũ tư vấn',
    ADMISSION_ITEM_CREATE: 'Thêm mục tuyển sinh', ADMISSION_ITEM_UPDATE: 'Sửa mục tuyển sinh', ADMISSION_ITEM_DELETE: 'Xóa mục tuyển sinh',
    APPOINTMENT_CHECKED_IN: 'Check-in lịch hẹn', APPOINTMENT_COMPLETED: 'Tiếp nhận hồ sơ', APPOINTMENT_CANCELLED: 'Hủy lịch hẹn', APPOINTMENT_NO_SHOW: 'Đánh dấu vắng', APPOINTMENT_ERASED: 'Thí sinh tự xóa thông tin cá nhân',
    APPOINTMENT_EXPORT: 'Xuất danh sách lịch hẹn', REGISTRATION_CREATED: 'Thí sinh đăng ký xét tuyển trực tuyến', REGISTRATION_UPDATED: 'Thí sinh gửi lại đăng ký xét tuyển', REGISTRATION_UPDATE: 'Cập nhật đăng ký xét tuyển', REGISTRATION_EXPORT: 'Xuất danh sách đăng ký xét tuyển', IMPORT_CREATE: 'Tạo lô nhập liệu', IMPORT_APPLY: 'Nạp dữ liệu từ lô nhập liệu', IMPORT_DISCARD: 'Xóa lô nhập liệu', MAJOR_RENAME_CODE: 'Đổi mã ngành', SLOT_UPDATE: 'Sửa khung giờ', HOLIDAY_SET: 'Đặt ngày nghỉ', HOLIDAY_REMOVE: 'Bỏ ngày nghỉ',
    DAY_LIMIT_SET: 'Đặt giới hạn hồ sơ ngày', DAY_LIMIT_REMOVE: 'Bỏ giới hạn hồ sơ ngày',
    FAQ_CREATE: 'Thêm hỏi đáp', FAQ_UPDATE: 'Sửa hỏi đáp', FAQ_APPROVED: 'Duyệt hỏi đáp', FAQ_ARCHIVED: 'Lưu trữ hỏi đáp', FAQ_DRAFT: 'Chuyển hỏi đáp về nháp',
    HANDOFF_ASSIGNED: 'Nhận câu hỏi', HANDOFF_ANSWERED: 'Trả lời câu hỏi', HANDOFF_CLOSED: 'Đóng câu hỏi', HANDOFF_PROMOTE_FAQ: 'Đưa câu trả lời vào hỏi đáp',
    KB_UPLOAD: 'Tải tài liệu', KB_PUBLISH: 'Công bố tài liệu', KB_ARCHIVE: 'Lưu trữ tài liệu', KB_REPROCESS: 'Xử lý lại tài liệu', KB_RELEARN: 'Học lại kho tri thức',
  };
  const TARGET = {
    MAJOR: 'Ngành', ADMISSION_ITEM: 'Mục tuyển sinh', CONTACT_CARD: 'Thẻ cán bộ tư vấn', APPOINTMENT: 'Lịch hẹn', REGISTRATION: 'Đăng ký xét tuyển', IMPORT: 'Nhập liệu AI', LEVEL: 'Hệ tuyển sinh', FEE: 'Kinh phí', RECOMMEND: 'Gợi ý ngành',
    FAQ: 'Hỏi đáp', HANDOFF: 'Câu hỏi chờ cán bộ', KB_DOCUMENT: 'Tài liệu', CONFIG: 'Tham số', STAFF: 'Tài khoản', SYSTEM: 'Hệ thống', AI: 'AI', AI_KEY: 'Khóa AI',
  };
  const FIELD = {
    name: 'Tên', faculty: 'Khoa', description: 'Mô tả', state_support: 'Nhà nước hỗ trợ', enterprise_support: 'Doanh nghiệp hỗ trợ', support_needs_verify: 'Cần xác minh',
    is_active: 'Hiển thị', internal_note: 'Ghi chú nội bộ', quota_limit: 'Giới hạn chỉ tiêu', quota_warn_at: 'Báo vàng khi còn', support_mode: 'Cách tính hỗ trợ',
    support_custom: 'Cách hỗ trợ khác', recommend_priority: 'Ưu tiên gợi ý', levels: 'Hệ tuyển', tuition_per_month_min: 'Học phí từ', tuition_per_month_max: 'Học phí đến',
    quota_cs1: 'Chỉ tiêu CS1', quota_cs2: 'Chỉ tiêu CS2', quota_cs3: 'Chỉ tiêu CS3', duration: 'Thời gian học', tuition_min: 'Học phí từ', tuition_max: 'Học phí đến',
    tuition_note: 'Ghi chú học phí', methods: 'Phương thức', note: 'Ghi chú', title: 'Tên', amount: 'Số tiền', amount_text: 'Mức', condition: 'Điều kiện', kind: 'Loại',
    in_tuition: 'Gồm trong học phí', major_code: 'Ngành', level: 'Hệ', order_no: 'Thứ tự', abbr: 'Viết tắt', shortName: 'Tên ngắn', educationLevels: 'Đầu vào',
    isActive: 'Đang tuyển', orderNo: 'Thứ tự', text: 'Nội dung', type: 'Nhóm',
  };

  const KIND = { TUITION: 'Học phí', FEE: 'Khoản thu khác', COLLECT: 'Thu hộ – chi hộ', SCHOLARSHIP: 'Học bổng đầu vào', DISCOUNT: 'Miễn giảm theo diện' };
  /** "16:05 04/12/2026" theo giờ Việt Nam. */
  function dt(iso) {
    if (!iso) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
  }
  const show = (v) => (v === null || v === undefined || v === '' ? '(trống)' : typeof v === 'boolean' ? (v ? 'Có' : 'Không') : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v));

  /** Chi tiết thay đổi: {changes:{k:{from,to}}}, {from,to} (tham số), bảng theo hệ {programs:{LEVEL:{…}}}, hoặc các trường còn lại. */
  function details(a) {
    const p = a.payload || {};
    const rows = [];
    const change = (label, from, to) => rows.push(el('li', {}, el('strong', {}, `${label}: `), el('del', {}, show(from)), ' → ', el('ins', {}, show(to))));
    if (a.target_type === 'CONFIG' && ('from' in p || 'to' in p)) change(a.target_id, p.from, p.to);
    else if (('from' in p || 'to' in p) && Object.keys(p).length <= 3) change('Giá trị', p.from, p.to);
    if (p.changes && typeof p.changes === 'object') for (const [k, c] of Object.entries(p.changes)) change(FIELD[k] || k, c?.from, c?.to);
    if (p.programs && !Array.isArray(p.programs) && typeof p.programs === 'object') {
      for (const [lv, c] of Object.entries(p.programs)) {
        if (typeof c === 'string') rows.push(el('li', {}, el('strong', {}, `Hệ ${lv}: `), c));
        else for (const [k, d] of Object.entries(c)) change(`Hệ ${lv} – ${FIELD[k] || k}`, d?.from, d?.to);
      }
    }
    if (!rows.length) {
      for (const [k, v] of Object.entries(p)) {
        if (['changes', 'programs', 'ids'].includes(k) || v === null || v === undefined || v === '') continue;
        rows.push(el('li', {}, el('strong', {}, `${FIELD[k] || k}: `), (k === 'kind' && KIND[v]) || show(v).slice(0, 300)));
      }
    }
    if (a.reason) rows.push(el('li', {}, el('strong', {}, 'Lý do: '), a.reason));
    return rows.length ? el('ul', { class: 'diff-list' }, rows.slice(0, 40)) : el('span', { class: 'tiny muted' }, 'Không có chi tiết');
  }
  const targetText = (a) => {
    const name = a.payload?.name || a.payload?.title;
    const id = String(a.target_id || '').replace(/^day:(\d{4})-(\d{2})-(\d{2})/, 'Ngày $3/$2/$1').replace(/^slot:/, 'Khung ');
    return [el('span', { class: 'small muted' }, TARGET[a.target_type] || a.target_type), ' ', name ? el('strong', {}, name) : null, id && !name ? id : null, name && id ? el('span', { class: 'tiny muted' }, ` (${id})`) : null];
  };

  /** Khung "Niêm phong nhật ký" (Quản trị, Lãnh đạo): lần kiểm tra gần nhất, mốc Telegram, nút kiểm tra ngay. */
  async function integrityBox() {
    let st;
    try { st = await apiClient.get('/api/admin/audit/integrity'); } catch { return null; } // không có quyền -> không hiện
    const box = el('div', { class: 'panel mb-m', 'data-integrity': '' });
    const paint = (last) => {
      const ok = last?.ok;
      box.replaceChildren(
        el('h3', {}, '🔏 Niêm phong nhật ký (chống sửa/xóa)'),
        el('p', { class: 'small' }, 'Mỗi thao tác được nối vào chuỗi băm SHA-256; CSDL chặn sửa/xóa nhật ký. Mốc niêm phong được gửi kèm báo cáo Telegram định kỳ làm bằng chứng bên ngoài.'),
        el('p', {}, last
          ? el('span', { class: `badge ${ok ? 'badge--go' : 'badge--stop'}` }, ok ? `Toàn vẹn ✓ – đã kiểm ${last.checked.toLocaleString('vi-VN')} dòng lúc ${dt(last.at)}` : `PHÁT HIỆN BẤT THƯỜNG lúc ${dt(last.at)}`)
          : el('span', { class: 'badge badge--wait' }, 'Chưa kiểm tra lần nào (tự kiểm tra lúc 3 giờ sáng)')),
        last && !ok ? el('ul', { class: 'diff-list' }, last.problems.map((x) => el('li', {}, `${x.seq ? `Dòng #${x.seq}: ` : ''}${x.reason}`))) : null,
        el('p', { class: 'tiny muted' }, `Mốc hiện tại: #${st.current.seq} · ${st.current.hash.slice(0, 12)}`,
          st.telegramAnchor ? ` · mốc đã gửi Telegram: #${st.telegramAnchor.seq} · ${st.telegramAnchor.hash}` : ''),
        el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'audit-verify' }, 'Kiểm tra ngay'));
    };
    paint(st.last);
    box._paint = paint;
    return box;
  }

  /** Dựng khung nhật ký (bộ lọc, bảng, phân trang, xuất CSV) vào phần tử root. */
  async function render(root, { title = null } = {}) {
    const st = root._auditState || (root._auditState = { page: 1 });
    const q = new URLSearchParams();
    for (const k of ['from', 'to', 'q', 'action', 'actorId', 'targetType']) if (st[k]) q.set(k, st[k]);
    if (st.mine) q.set('mine', 'true');
    q.set('page', String(st.page)); q.set('size', '50');
    const r = await apiClient.get(`/api/admin/audit?${q}`);
    const pages = Math.max(1, Math.ceil(r.total / r.size));
    const form = el('form', { class: 'toolbar', 'data-action': 'audit-filter' },
      el('label', {}, 'Từ ngày', el('input', { type: 'date', name: 'from', value: st.from || '' })),
      el('label', {}, 'Đến ngày', el('input', { type: 'date', name: 'to', value: st.to || '' })),
      r.scope === 'OWN' ? null : el('label', {}, 'Người thao tác', el('select', { name: 'actorId' }, el('option', { value: '' }, 'Tất cả'),
        r.facets.actors.map((x) => el('option', { value: x.id, selected: String(x.id) === String(st.actorId) }, x.name || `#${x.id}`)))),
      el('label', {}, 'Thao tác', el('select', { name: 'action' }, el('option', { value: '' }, 'Tất cả'),
        r.facets.actions.map((x) => el('option', { value: x.action, selected: x.action === st.action }, `${ACTION[x.action] || x.action} (${x.n})`)))),
      el('label', { class: 'grow' }, 'Tìm', el('input', { name: 'q', value: st.q || '', placeholder: 'Mã hẹn, mã ngành, nội dung…' })),
      r.scope === 'OWN' ? null : el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'mine', checked: Boolean(st.mine) }), 'Chỉ thao tác của tôi'),
      el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lọc'),
      el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'audit-export' }, 'Xuất CSV'));
    const integrity = r.scope === 'OWN' ? null : await integrityBox();
    root.replaceChildren(
      title ? el('h3', {}, title) : null,
      integrity,
      el('p', { class: 'small muted' }, r.scope === 'ALL' ? 'Toàn bộ thao tác trên hệ thống.' : r.scope === 'ADMISSION'
        ? 'Mọi thao tác nghiệp vụ tuyển sinh: ngành, hệ, kinh phí, thông tin tuyển sinh, liên hệ, lịch hẹn (tiếp nhận, check-in, hủy, giới hạn ngày), hỏi đáp, câu hỏi chờ cán bộ, kho tri thức.'
        : 'Các thao tác do chính bạn thực hiện.'),
      form,
      admin.table(['Thời gian', 'Người thao tác', 'Thao tác', 'Đối tượng', 'Chi tiết'], r.items.map((a) => el('tr', {},
        el('td', { class: 'audit-time small' }, dt(a.created_at)),
        el('td', { class: 'small' }, a.actor_name || 'Hệ thống', a.actor_id === r.me ? el('span', { class: 'badge badge--wait' }, ' Tôi') : null),
        el('td', { class: 'small' }, el('strong', {}, ACTION[a.action] || a.action)),
        el('td', { class: 'small' }, targetText(a)),
        el('td', {}, el('details', {}, el('summary', { class: 'small' }, 'Xem'), details(a))))), 'Không có thao tác nào khớp bộ lọc'),
      el('div', { class: 'pager' }, el('span', { class: 'muted' }, `${r.total.toLocaleString('vi-VN')} thao tác · trang ${r.page}/${pages}`),
        el('button', { class: 'btn btn--sm', 'data-action': 'audit-page', 'data-p': String(r.page - 1), disabled: r.page <= 1 }, '‹ Trước'),
        el('button', { class: 'btn btn--sm', 'data-action': 'audit-page', 'data-p': String(r.page + 1), disabled: r.page >= pages }, 'Sau ›')));
    root._auditQuery = q;
  }

  const hostOf = (n) => n.closest('[data-audit]');
  actionDelegate.register({
    'audit-filter'(f) {
      const host = hostOf(f);
      const fd = new FormData(f);
      host._auditState = { page: 1, from: fd.get('from'), to: fd.get('to'), q: fd.get('q'), action: fd.get('action'), actorId: fd.get('actorId') || '', mine: fd.get('mine') === 'on' };
      render(host).catch((e) => toast(e.message, 'error'));
    },
    async 'audit-verify'(b) {
      const box = b.closest('[data-integrity]');
      b.disabled = true; b.textContent = 'Đang kiểm tra…';
      try {
        const r = await apiClient.post('/api/admin/audit/verify', {});
        toast(r.ok ? `Nhật ký toàn vẹn (${r.checked} dòng)` : 'Phát hiện nhật ký bị sửa/xóa – đã báo Telegram', r.ok ? 'ok' : 'error');
        const host = hostOf(b); if (host) await render(host); else box._paint(r);
      } catch (e) { toast(e.message, 'error'); b.disabled = false; b.textContent = 'Kiểm tra ngay'; }
    },
    'audit-page'(b) { const host = hostOf(b); host._auditState.page = Number(b.dataset.p); render(host).catch((e) => toast(e.message, 'error')); },
    async 'audit-export'(b) {
      const host = hostOf(b);
      const q = new URLSearchParams(host._auditQuery); q.delete('page'); q.delete('size');
      try {
        const res = await apiClient.raw('GET', `/api/admin/audit/export?${q}`);
        const blob = await res.blob();
        const a = el('a', { href: URL.createObjectURL(blob), download: `nhat-ky-thao-tac_${new Date().toISOString().slice(0, 10)}.csv` });
        document.body.append(a); a.click(); a.remove();
      } catch (e) { toast(e.message, 'error'); }
    },
  });

  admin.register({
    id: 'audit', title: 'Nhật ký thao tác', perm: 'AUDIT_VIEW',
    async render(root) {
      const host = el('div', { 'data-audit': '' });
      root.replaceChildren(host);
      await render(host);
    },
  });

  admin.audit = { render, dt, ACTION, TARGET };
})();
