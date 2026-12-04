/**
 * Tab Cấu hình & nhật ký (Quản trị hệ thống): tham số chung theo nhóm (AI và bảo mật đăng nhập nằm ở tab riêng),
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

  admin.register({
    id: 'system', title: 'Cấu hình & nhật ký', perm: 'CONFIG', events: ['JOB_UPDATED'],
    async render(root) {
      const view = root.dataset.sysView || 'CONFIG';
      const tabs = el('div', { class: 'subtabs', role: 'tablist' }, [['CONFIG', 'Tham số cấu hình'], ['AUDIT', 'Nhật ký thao tác'], ['JOBS', 'Việc nền']].map(([k, label]) => el('button', {
        class: `btn btn--sm ${k === view ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(k === view), 'data-action': 'sys-view', 'data-value': k,
      }, label)));
      if (view === 'AUDIT') {
        const host = el('div', { 'data-audit': '' });
        root.replaceChildren(tabs, host);
        await admin.audit.render(host);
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
  });
})();
