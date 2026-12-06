/**
 * Tab Cấu hình & nhật ký (Quản trị hệ thống): tham số chung theo nhóm (AI và bảo mật đăng nhập nằm ở tab riêng), tình trạng hệ thống + gửi thử cảnh báo,
 * nhật ký thao tác đầy đủ (lọc theo ngày, người, thao tác; chi tiết từng thay đổi; thời gian "HH:mm dd/mm/yyyy"), việc nền.
 */
(function () {
  'use strict';
  const GROUPS = [
    ['GENERAL', 'Chung'],
    ['CONTACT', 'Liên hệ, khung chat và kênh'],
    ['RECOMMEND', 'Gợi ý ngành'],
    ['APPOINTMENT', 'Đặt lịch nộp hồ sơ, giới hạn hồ sơ, OTP'],
  ];
  const JOB_LABEL = {
    INGEST_DOCUMENT: 'Xử lý tài liệu', REEMBED_ALL: 'Tạo lại vector', CLASSIFY_MESSAGES: 'Phân loại câu hỏi', PURGE_OLD_DATA: 'Dọn dữ liệu cũ',
    GENERATE_SLOTS: 'Tạo khung giờ hẹn', APPOINTMENT_NO_SHOW: 'Đánh dấu vắng hẹn',
  };
  const JOB_STATUS = { DONE: ['Xong', 'badge--go'], FAILED: ['Lỗi', 'badge--stop'], RUNNING: ['Đang chạy', 'badge--wait'], QUEUED: ['Chờ', 'badge--wait'] };

  const STATUS = { ok: ['Bình thường', 'badge--go'], warn: ['Cảnh báo', 'badge--wait'], down: ['Sự cố', 'badge--stop'], unknown: ['Không rõ', ''] };
  const CHANNEL = { telegram: 'Telegram', webhook: 'Webhook (Google Chat / Discord / Slack)' };
  const uptime = (sec) => {
    const d = Math.floor(sec / 86400); const h = Math.floor((sec % 86400) / 3600); const m = Math.floor((sec % 3600) / 60);
    return `${d ? `${d} ngày ` : ''}${h ? `${h} giờ ` : ''}${m} phút`;
  };
  /** Tình trạng hệ thống: cùng số liệu với /api/health/deep (máy chủ tự kiểm tra 5 phút/lần và gửi cảnh báo). */
  function healthView(h) {
    const [label, cls] = STATUS[h.status] || STATUS.unknown;
    const ai = h.checks?.ai || {}; const db = h.checks?.db || {}; const jobs = h.checks?.jobs || {};
    const row = (k, v, note) => el('tr', {}, el('th', { scope: 'row' }, k), el('td', {}, v), el('td', { class: 'small muted' }, note || ''));
    return el('div', {},
      el('section', { class: 'panel settings' },
        el('div', { class: 'panel-head' },
          el('div', {}, el('h3', { class: 'mb-0' }, 'Tình trạng hiện tại ', el('span', { class: `badge ${cls}` }, label)),
            el('p', { class: 'small muted mb-0' }, `Kiểm tra lúc ${admin.dt(h.checkedAt)} · máy chủ đã chạy ${uptime(h.uptimeSeconds || 0)}`)),
          el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'health-refresh' }, 'Kiểm tra lại')),
        h.problems?.length ? el('ul', { class: 'note mt-s' }, h.problems.map((p) => el('li', {}, p))) : null,
        admin.table(['Hạng mục', 'Kết quả', 'Ghi chú'], [
          row('Cơ sở dữ liệu', db.down ? 'Không kết nối được' : `${db.latencyMs ?? '–'} ms`, 'Chậm hơn 1.500 ms là cảnh báo'),
          row('Trợ lý AI', ai.configured ? `${ai.calls ?? 0} lượt gọi, ${ai.errors ?? 0} lỗi (15 phút gần nhất)` : 'Chưa có khóa AI', ai.configured ? 'Lỗi từ 50% (khi có ≥ 3 lượt) là cảnh báo' : 'Trả lời bằng Hỏi đáp + trích văn bản'),
          row('Việc nền', `${jobs.failed24h ?? 0} lỗi trong 24 giờ, ${jobs.stuck ?? 0} đang kẹt`, ''),
        ])),
      el('section', { class: 'panel settings mt-m' },
        el('h3', { class: 'mb-0' }, 'Kênh nhận cảnh báo'),
        h.channels?.length
          ? el('p', { class: 'small' }, `Đang bật: ${h.channels.map((c) => CHANNEL[c] || c).join(', ')}. Khi có sự cố, máy chủ gửi tin và nhắc lại theo ALERT_REPEAT_MINUTES; hết sự cố sẽ báo "đã ổn định".`)
          : el('p', { class: 'small' }, 'Chưa cấu hình kênh nào. Thêm ALERT_TELEGRAM_BOT_TOKEN và ALERT_TELEGRAM_CHAT_ID (hoặc ALERT_WEBHOOK_URL) vào .env hoặc biến môi trường trên Render, rồi khởi động lại máy chủ. Hướng dẫn: docs/GIAM-SAT-HE-THONG.md.'),
        h.channels?.length ? el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', type: 'button', 'data-action': 'health-test-alert' }, 'Gửi tin thử')) : null,
        el('div', { id: 'alert-test-result' })));
  }

  admin.register({
    id: 'system', title: 'Cấu hình & nhật ký', perm: 'CONFIG', events: ['JOB_UPDATED'],
    async render(root) {
      const view = root.dataset.sysView || 'CONFIG';
      const tabs = el('div', { class: 'subtabs', role: 'tablist' }, [['CONFIG', 'Tham số cấu hình'], ['HEALTH', 'Tình trạng hệ thống'], ['AUDIT', 'Nhật ký thao tác'], ['JOBS', 'Việc nền']].map(([k, label]) => el('button', {
        class: `btn btn--sm ${k === view ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(k === view), 'data-action': 'sys-view', 'data-value': k,
      }, label)));
      if (view === 'AUDIT') {
        const host = el('div', { 'data-audit': '' });
        root.replaceChildren(tabs, host);
        await admin.audit.render(host);
        return;
      }
      if (view === 'HEALTH') {
        root.replaceChildren(tabs, healthView(await apiClient.get('/api/admin/system/health')));
        return;
      }
      if (view === 'JOBS') {
        const jobs = await apiClient.get('/api/admin/system/jobs');
        root.replaceChildren(tabs, el('p', { class: 'small muted' }, 'Các việc chạy ngầm gần nhất (thời gian theo giờ Việt Nam).'),
          admin.table(['#', 'Loại', 'Trạng thái', 'Tạo lúc', 'Cập nhật lúc', 'Lần chạy', 'Lỗi'], jobs.items.map((j) => el('tr', {},
            el('td', {}, String(j.id)), el('td', { class: 'small' }, JOB_LABEL[j.type] || j.type, el('div', { class: 'tiny muted' }, j.type)),
            el('td', {}, el('span', { class: `badge ${(JOB_STATUS[j.status] || ['', ''])[1]}` }, (JOB_STATUS[j.status] || [j.status])[0])),
            el('td', { class: 'small audit-time' }, admin.dt(j.created_at)), el('td', { class: 'small audit-time' }, admin.dt(j.updated_at)),
            el('td', { class: 'small' }, `${j.attempts ?? ''}${j.max_attempts ? `/${j.max_attempts}` : ''}`),
            el('td', { class: 'small' }, j.last_error || '')))));
        return;
      }
      const configs = await admin.configs();
      root.replaceChildren(tabs,
        el('p', { class: 'small muted' }, 'Thay đổi có hiệu lực ngay trên mọi máy chủ và được ghi vào nhật ký (ai sửa, lúc nào, giá trị cũ → mới). Tham số AI nằm ở tab "Cài đặt AI"; chính sách mật khẩu ở tab "Tài khoản cán bộ".'),
        GROUPS.map(([g, title]) => {
          const rows = configs.filter((c) => c.group === g);
          if (!rows.length) return null;
          return el('section', { class: 'panel settings' },
            el('h3', { class: 'mb-0' }, title),
            el('form', { class: 'settings-form mt-s', 'data-action': 'config-save-group' }, rows.map((c) => {
              const row = admin.configField(c);
              if (c.updatedAt) row.querySelector('.hint')?.append(el('span', { class: 'tiny muted' }, ` Sửa lần cuối: ${admin.dt(c.updatedAt)}`));
              return row;
            }),
            el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu thay đổi'))));
        }));
    },
  });
  actionDelegate.register({
    'config-save-group': (form) => admin.saveConfigs(form),
    'sys-view': (b) => { $('#tab').dataset.sysView = b.dataset.value; admin.reload(); },
    'health-refresh': () => admin.reload(),
    async 'health-test-alert'(b) {
      const out = $('#alert-test-result');
      b.disabled = true;
      try {
        const r = await apiClient.post('/api/admin/system/health/test-alert', {});
        out.replaceChildren(el('ul', { class: 'small mt-s' }, r.results.map((x) => el('li', {}, `${CHANNEL[x.channel] || x.channel}: `, x.ok ? el('strong', {}, 'đã gửi ✓') : el('span', { class: 'badge badge--stop' }, `lỗi – ${x.error}`)))));
      } catch (e) {
        out.replaceChildren(el('p', { class: 'note' }, e.message));
      } finally { b.disabled = false; }
    },
  });
})();
