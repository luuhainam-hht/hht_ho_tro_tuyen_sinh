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
    GENERATE_SLOTS: 'Tạo khung giờ hẹn', APPOINTMENT_NO_SHOW: 'Đánh dấu vắng hẹn', VERIFY_AUDIT: 'Kiểm tra nhật ký không bị sửa',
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

  const MODE_VI = { DEMO: 'Chạy thử (mã hiện trên màn hình)', SMS: 'Tin nhắn SMS', ZALO: 'Tin Zalo', ZALO_SMS: 'Zalo trước, lỗi thì SMS' };
  /** Trạng thái kết nối Zalo OA, dán mã làm mới (refresh token), gửi thử mã tới một số điện thoại. */
  const TPL_KEYS = /^ZALO_ZNS_(REMIND|STATUS|EVENT|CAMPAIGN)_(TEMPLATE_ID|DATA)$/;
  /** Khung các loại tin Zalo theo mẫu (ngoài OTP): mã mẫu, tham số, biến dùng được, gửi thử. */
  function templatesView(t) {
    return el('section', { class: 'panel settings mt-m' },
      el('h3', { class: 'mb-0' }, 'Các loại tin Zalo khác (mẫu ZNS/ZBS)'),
      el('p', { class: 'small' }, 'Zalo chỉ cho gửi tin theo số điện thoại bằng mẫu đã đăng ký và được duyệt; mỗi loại tin một mẫu, mỗi tin tính phí. ',
        'Đăng ký mẫu ở trang quản lý ZNS của OA, đặt tên tham số khớp cột "Tham số" (hoặc sửa cột này cho khớp mẫu), chờ duyệt rồi dán mã mẫu vào đây. Để trống = tắt loại tin đó, mọi chức năng khác vẫn chạy.'),
      el('form', { class: 'form', 'data-action': 'zalo-tpl-save' },
        t.items.map((k) => el('fieldset', { class: 'zalo-tpl', 'data-kind': k.kind },
          el('legend', {}, k.label, ' ', k.templateId ? el('span', { class: 'badge badge--go' }, 'Đang bật') : el('span', { class: 'badge' }, 'Đang tắt')),
          el('p', { class: 'tiny muted mb-0' }, `Gửi khi: ${k.when}. Biến dùng được: ${[...k.vars, 'hotline'].map((x) => `{${x}}`).join(' ')}`),
          el('div', { class: 'form-grid' },
            el('label', {}, 'Mã mẫu tin (template_id)', el('input', { name: `id_${k.kind}`, inputmode: 'numeric', value: k.templateId, placeholder: 'Để trống = tắt', autocomplete: 'off' })),
            el('label', { class: 'span-2' }, 'Tham số (JSON: tên tham số trong mẫu → nội dung)', el('input', { name: `data_${k.kind}`, value: k.data, spellcheck: 'false' }))),
          el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'zalo-tpl-test', 'data-kind': k.kind, disabled: !k.templateId || !t.ready }, 'Gửi thử loại tin này')))),
        el('label', {}, 'Số điện thoại nhận tin thử', el('input', { name: 'testPhone', id: 'zalo-tpl-phone', inputmode: 'tel', placeholder: '09… (số của bạn)' })),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, 'Lưu các mẫu tin'))),
      el('div', { id: 'zalo-tpl-result' }),
      t.ready ? null : el('p', { class: 'tiny muted' }, 'Nút "Gửi thử" mở khi Zalo OA đã sẵn sàng (đủ App ID, App Secret, mã kết nối).'));
  }

  function zaloView(z) {
    const step = (ok, text, hint) => el('li', {}, el('span', { class: `badge ${ok ? 'badge--go' : 'badge--wait'}` }, ok ? '✓' : 'Chưa'), ' ', text, hint ? el('div', { class: 'tiny muted' }, hint) : null);
    const usingZalo = z.otpMode === 'ZALO' || z.otpMode === 'ZALO_SMS';
    return el('div', {},
      el('section', { class: 'panel settings' },
        el('h3', { class: 'mb-0' }, 'Gửi mã xác thực cho thí sinh qua Zalo ', el('span', { class: `badge ${z.ready && !z.lastError ? 'badge--go' : 'badge--wait'}` }, z.ready && !z.lastError ? 'Sẵn sàng' : 'Chưa sẵn sàng')),
        el('p', { class: 'small' }, 'Thí sinh nhận mã 6 số trong Zalo (tin mẫu ZNS/ZBS từ Zalo Official Account của Trường) theo số điện thoại, không cần quan tâm OA trước. Rẻ hơn SMS, gần như thí sinh nào cũng dùng Zalo. Hướng dẫn đăng ký: docs/GUI-MA-QUA-ZALO.md.'),
        el('ul', { class: 'zalo-steps small' },
          step(z.appConfigured, `Ứng dụng Zalo: App ID + App Secret${z.appId ? ` (App ID ${z.appId})` : ''}`, 'Nhập ở khung "Cấu hình API Zalo OA" bên dưới'),
          step(Boolean(z.templateId), `Mẫu tin OTP đã duyệt${z.templateId ? `: #${z.templateId}` : ''}`, 'Nhập ở khung "Cấu hình API Zalo OA" bên dưới'),
          step(z.hasToken || z.envRefreshToken, 'Mã kết nối OA (refresh token)', z.accessExpiresAt ? `Mã truy cập còn hạn tới ${admin.dt(z.accessExpiresAt)} – tự làm mới` : 'Dán ở ô bên dưới'),
          step(usingZalo, `Cách gửi OTP đang là: ${MODE_VI[z.otpMode] || z.otpMode}`, 'Chọn "Zalo trước, lỗi thì gửi SMS" ở khung bên dưới')),
        z.devMode ? el('p', { class: 'note small' }, 'Đang bật chế độ thử nghiệm Zalo: chỉ gửi được tới số điện thoại quản trị OA/ứng dụng, không tính phí.') : null,
        z.lastError ? el('p', { class: 'note note--stop small' }, `Lỗi gần nhất (${admin.dt(z.updatedAt)}): ${z.lastError}`) : null),
      el('section', { class: 'panel settings mt-m' },
        el('h3', { class: 'mb-0' }, 'Cấu hình API Zalo OA'),
        el('p', { class: 'small' }, 'Lấy App ID, App Secret ở developers.zalo.me › ứng dụng đã liên kết với OA của Trường › Thiết lập. Mã mẫu tin (template_id) là mẫu OTP Zalo đã duyệt. App Secret được mã hóa khi lưu và không hiển thị lại; để trống ô này nếu không đổi.'),
        el('form', { class: 'form', 'data-action': 'zalo-app' },
          el('div', { class: 'form-grid' },
            el('label', {}, 'App ID', el('input', { name: 'appId', inputmode: 'numeric', value: z.appIdSource === 'ADMIN' ? z.appId || '' : '', placeholder: z.appIdSource === 'ENV' ? `Đang dùng biến môi trường (${z.appId})` : 'vd: 1234567890123456789', autocomplete: 'off' })),
            el('label', {}, 'App Secret', el('input', { name: 'appSecret', type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: z.appSecretSource === 'ADMIN' ? '•••••• (đã lưu – để trống nếu không đổi)' : z.appSecretSource === 'ENV' ? 'Đang dùng biến môi trường' : 'Dán App Secret' })),
            el('label', {}, 'Mã mẫu tin OTP (template_id)', el('input', { name: 'templateId', inputmode: 'numeric', value: z.templateId || '', placeholder: 'vd: 355330' })),
            el('label', {}, 'Tên tham số mã OTP trong mẫu', el('input', { name: 'otpParam', value: z.otpParam || 'otp' })),
            el('label', {}, 'Tham số thêm (JSON, không bắt buộc)', el('input', { name: 'extraData', value: z.extraData || '', placeholder: '{"minutes":"{minutes}"}' })),
            el('label', {}, 'Cách gửi mã OTP cho thí sinh', el('select', { name: 'otpMode' }, Object.entries(MODE_VI).map(([k, label]) => el('option', { value: k, selected: k === z.otpMode }, label))))),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'devMode', checked: z.devMode }), 'Chế độ thử nghiệm (chỉ gửi tới SĐT quản trị OA, không tính phí)'),
          z.appSecretSource === 'ADMIN' ? el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'clearAppSecret' }), 'Xóa App Secret đã lưu (quay về biến môi trường)') : null,
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', type: 'submit' }, 'Lưu cấu hình Zalo')))),
      el('section', { class: 'panel settings mt-m' },
        el('h3', { class: 'mb-0' }, 'Mã kết nối Zalo OA (refresh token)'),
        el('p', { class: 'small' }, 'Lấy ở developers.zalo.me › Công cụ › API Explorer (chọn OA, bấm "Lấy Access Token", chép "Refresh Token"). Mã được mã hóa trước khi lưu, mỗi mã chỉ dùng 1 lần; hệ thống tự làm mới hằng ngày. Chỉ cần dán lại khi trang này báo lỗi.'),
        el('form', { class: 'form', 'data-action': 'zalo-token' },
          el('label', {}, 'Refresh token', el('input', { name: 'refreshToken', type: 'password', autocomplete: 'off', required: true, spellcheck: 'false' })),
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', type: 'submit', disabled: !z.appConfigured }, 'Lưu và kiểm tra')))),
      el('section', { class: 'panel settings mt-m' },
        el('h3', { class: 'mb-0' }, 'Gửi thử'),
        el('form', { class: 'form', 'data-action': 'zalo-test' },
          el('label', {}, 'Số điện thoại nhận thử', el('input', { name: 'phone', inputmode: 'tel', required: true, placeholder: '09…' })),
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--sm', type: 'submit', disabled: !z.ready }, 'Gửi mã thử qua Zalo'))),
        el('div', { id: 'zalo-test-result' })));
  }

  admin.register({
    id: 'system', title: 'Cấu hình & nhật ký', perm: 'CONFIG', events: ['JOB_UPDATED'],
    async render(root) {
      const view = root.dataset.sysView || 'CONFIG';
      const tabs = el('div', { class: 'subtabs', role: 'tablist' }, [['CONFIG', 'Tham số cấu hình'], ['HEALTH', 'Tình trạng hệ thống'], ['ZALO', 'Tin nhắn Zalo'], ['AUDIT', 'Nhật ký thao tác'], ['JOBS', 'Việc nền']].map(([k, label]) => el('button', {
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
      if (view === 'ZALO') {
        const [z, t] = await Promise.all([apiClient.get('/api/admin/system/zalo'), apiClient.get('/api/admin/system/zalo/templates')]);
        root.replaceChildren(tabs, zaloView(z), templatesView(t));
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
          const rows = configs.filter((c) => c.group === g && !TPL_KEYS.test(c.key));
          if (!rows.length) return null;
          return el('section', { class: 'panel settings' },
            el('h3', { class: 'mb-0' }, title),
            g === 'APPOINTMENT' ? el('p', { class: 'tiny muted' }, 'Mã mẫu tin Zalo (nhắc lịch, báo trạng thái, nhắc sự kiện, gửi hàng loạt) sửa ở tab "Tin nhắn Zalo".') : null,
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
    async 'zalo-app'(form) {
      const body = {
        appId: form.appId.value.trim(), templateId: form.templateId.value.trim(), otpParam: form.otpParam.value.trim() || 'otp',
        extraData: form.extraData.value.trim(), otpMode: form.otpMode.value, devMode: form.devMode.checked,
      };
      if (form.appSecret.value.trim()) body.appSecret = form.appSecret.value.trim();
      if (form.clearAppSecret?.checked) body.clearAppSecret = true;
      if (body.extraData) { try { JSON.parse(body.extraData); } catch { toast('Tham số thêm phải là JSON hợp lệ, vd {"minutes":"{minutes}"}', 'error'); return; } }
      try { await apiClient.put('/api/admin/system/zalo/app', body); toast('Đã lưu cấu hình Zalo OA', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'zalo-tpl-save'(form) {
      const items = $$('fieldset.zalo-tpl', form).map((f) => ({ kind: f.dataset.kind, templateId: form[`id_${f.dataset.kind}`].value.trim(), data: form[`data_${f.dataset.kind}`].value.trim() }));
      for (const it of items) { if (it.data) { try { JSON.parse(it.data); } catch { toast('Tham số phải là JSON hợp lệ, vd {"customer_name":"{name}"}', 'error'); return; } } }
      try { const r = await apiClient.put('/api/admin/system/zalo/templates', { items }); toast(r.changed ? 'Đã lưu mẫu tin Zalo' : 'Không có thay đổi', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'zalo-tpl-test'(b) {
      const phone = ($('#zalo-tpl-phone')?.value || '').replace(/[\s.-]/g, '');
      if (!/^0\d{9}$/.test(phone)) { toast('Nhập số điện thoại nhận thử (10 số)', 'error'); $('#zalo-tpl-phone')?.focus(); return; }
      b.disabled = true;
      const box = $('#zalo-tpl-result');
      try {
        const r = await apiClient.post('/api/admin/system/zalo/templates/test', { kind: b.dataset.kind, phone });
        box.replaceChildren(el('p', { class: 'note note--go small' }, `Đã gửi tới ${phone}. Tham số đã gửi: ${JSON.stringify(r.data)}`));
      } catch (e) {
        box.replaceChildren(el('p', { class: 'note note--stop small' }, `Gửi lỗi: ${e.message}. Kiểm tra mã mẫu và tên tham số có khớp mẫu đã duyệt không.`));
      } finally { b.disabled = false; }
    },
    async 'zalo-token'(form) {
      try { await apiClient.put('/api/admin/system/zalo/refresh-token', { refreshToken: form.refreshToken.value.trim() }); toast('Đã kết nối Zalo OA', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'zalo-test'(form) {
      const out = $('#zalo-test-result');
      try {
        const r = await apiClient.post('/api/admin/system/zalo/test', { phone: form.phone.value.trim() });
        out.replaceChildren(el('p', { class: 'note small' }, `Đã gửi ✓ – mã thử là ${r.code}. Kiểm tra Zalo của số ${form.phone.value.trim()}.`));
      } catch (e) { out.replaceChildren(el('p', { class: 'note note--stop small' }, e.message)); }
    },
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
