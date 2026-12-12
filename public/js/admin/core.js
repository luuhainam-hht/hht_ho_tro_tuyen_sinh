/**
 * Khung Admin: đăng nhập, phân quyền hiển thị tab (theo PERMISSION_GROUPS phía server – server vẫn
 * kiểm tra lại mọi thao tác), điều hướng tab, realtime qua WebSocket đã xác thực.
 */
(function () {
  'use strict';
  // Danh sách nhóm quyền do máy chủ trả (/api/auth/me -> user.permissions, nguồn: src/constants/roles.js).
  // Giao diện chỉ dùng để ẩn/hiện; máy chủ vẫn kiểm tra lại mọi thao tác.
  const ROLE_LABEL = { SUPER_ADMIN: 'Quản trị hệ thống', LEADER: 'Lãnh đạo', ADMISSION_OFFICE: 'Phòng Tuyển sinh', FACULTY: 'Cán bộ Khoa', ADVISOR: 'Cán bộ tư vấn' };
  const tabs = [];
  let current = null;
  let user = null;
  let policy = { passwordMinLength: 10 };
  const refreshers = new Map();

  // Lựa chọn có sẵn cho một số tham số (máy chủ vẫn kiểm tra lại).
  const ENUMS = {
    AI_TONE: { THAN_THIEN: 'Thân thiện, gần gũi', TRANG_TRONG: 'Lịch sự, trang trọng', NGAN_GON: 'Ngắn gọn, đi thẳng vào ý' },
    TWO_FACTOR_REQUIRED: { NONE: 'Không bắt buộc (ai muốn thì tự liên kết)', SUPER_ADMIN: 'Quản trị hệ thống', MANAGERS: 'Quản trị, Lãnh đạo, Phòng Tuyển sinh', ALL: 'Mọi cán bộ' },
    OTP_MODE: { DEMO: 'Chạy thử – mã hiện trên màn hình', SMS: 'Tin nhắn SMS', ZALO: 'Tin Zalo (OA của Trường)', ZALO_SMS: 'Zalo trước, lỗi thì gửi SMS' },
    NOTIFY_LOGINS: { ALL: 'Mọi cán bộ', ADMIN: 'Chỉ Quản trị và Lãnh đạo', OFF: 'Không liệt kê' },
    ...Object.fromEntries(['AI_PROVIDER_CHAT', 'AI_PROVIDER_RECOMMEND', 'AI_PROVIDER_ANALYTICS'].map((k) => [k, {
      BALANCE: 'Chia đều Groq + Gemini + Mindtek (giảm tải cho nhau)', GROQ: 'Groq (lỗi thì chuyển bên khác)', GEMINI: 'Gemini (lỗi thì chuyển bên khác)', MINDTEK: 'Mindtek (lỗi thì chuyển bên khác)', AUTO: 'Tự động (Groq → Gemini → Mindtek)',
    }])),
  };
  const MODEL_SUGGESTIONS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro', 'gemini-2.0-flash'];
  const GROQ_MODEL_SUGGESTIONS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
  const LONG_TEXT = new Set(['AI_EXTRA_INSTRUCTIONS', 'CHAT_GREETING', 'SUBMISSION_ADDRESS']);

  /** Một dòng cài đặt: tên + mô tả bên trái, ô nhập bên phải. data-config/data-initial để biết ô nào đã sửa. */
  function configField(c) {
    const id = `cfg-${c.key}`;
    const common = { id, 'data-config': c.key, 'data-initial': c.value };
    let control;
    if (c.valueType === 'BOOL') {
      const box = el('input', { ...common, type: 'checkbox', checked: c.value === 'true' });
      control = el('label', { class: 'check' }, box, el('span', {}, 'Bật'));
    } else if (ENUMS[c.key]) {
      control = el('select', common, Object.entries(ENUMS[c.key]).map(([k, v]) => el('option', { value: k, selected: k === c.value }, v)));
    } else if (c.valueType === 'INT' || c.valueType === 'NUMBER') {
      control = el('input', { ...common, type: 'number', value: c.value, inputmode: c.valueType === 'INT' ? 'numeric' : 'decimal', min: c.minBound ?? null, max: c.maxBound ?? null });
      control.step = c.valueType === 'INT' ? '1' : '0.01';
    } else if (LONG_TEXT.has(c.key) || c.valueType === 'JSON' || c.value.length > 60) {
      control = el('textarea', { ...common, rows: c.key === 'AI_EXTRA_INSTRUCTIONS' ? '5' : '3', maxlength: '2000' }, c.value);
    } else {
      control = el('input', { ...common, value: c.value });
      if (/MODEL$/.test(c.key)) control.setAttribute('list', /^GROQ_/.test(c.key) ? 'groq-model-suggestions' : 'model-suggestions');
    }
    const range = c.minBound !== null || c.maxBound !== null ? ` Giới hạn ${c.minBound ?? '…'} – ${c.maxBound ?? '…'}.` : '';
    return el('div', { class: 'setting-row' },
      el('div', {}, el('label', { for: id, class: 'setting-name' }, c.label || c.key), el('p', { class: 'hint mb-0' }, `${c.description}.${range}`.replace('..', '.'))),
      el('div', {}, control));
  }

  const fieldValue = (inp) => (inp.type === 'checkbox' ? String(inp.checked) : inp.value.trim());

  /** Lưu các ô đã sửa trong một vùng; dừng ở ô lỗi đầu tiên để người dùng sửa. */
  async function saveConfigs(root) {
    const changed = $$('[data-config]', root).filter((i) => fieldValue(i) !== i.dataset.initial);
    if (!changed.length) { toast('Chưa có thay đổi nào', 'info'); return 0; }
    for (const inp of changed) {
      try {
        const r = await apiClient.put(`/api/admin/system/configs/${inp.dataset.config}`, { value: fieldValue(inp) });
        inp.dataset.initial = r.config.value;
        if (inp.type !== 'checkbox') inp.value = r.config.value;
      } catch (e) {
        inp.focus();
        toast(e.message, 'error');
        return -1;
      }
    }
    toast(`Đã lưu ${changed.length} thay đổi`, 'ok');
    return changed.length;
  }

  /** Ô mật khẩu có nút Hiện/Ẩn, tùy chọn nút Tạo ngẫu nhiên, và dòng gợi ý độ mạnh. */
  function passwordInput(name, { autocomplete = 'new-password', generate = false, label = 'Mật khẩu', required = true, username = '', strength = true } = {}) {
    const input = el('input', { name, type: 'password', autocomplete, required });
    if (strength) input.setAttribute('minlength', String(policy.passwordMinLength));
    const status = el('span', { class: 'hint' });
    const check = () => {
      const v = input.value;
      const miss = [];
      if (v.length < policy.passwordMinLength) miss.push(`ít nhất ${policy.passwordMinLength} ký tự`);
      if (!/[A-Za-zÀ-ỹ]/.test(v)) miss.push('có chữ');
      if (!/\d/.test(v)) miss.push('có số');
      if (username && v.toLowerCase().includes(username.toLowerCase())) miss.push('không chứa tên đăng nhập');
      status.textContent = !v ? `Ít nhất ${policy.passwordMinLength} ký tự, có cả chữ và số.` : miss.length ? `Cần: ${miss.join(', ')}.` : 'Mật khẩu hợp lệ.';
      status.dataset.ok = String(Boolean(v) && !miss.length);
    };
    if (strength) { input.addEventListener('input', check); check(); }
    return el('label', {}, label,
      el('span', { class: 'pw-field' }, input,
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'pw-toggle' }, 'Hiện'),
        generate ? el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'pw-generate' }, 'Tạo ngẫu nhiên') : null),
      status);
  }

  /** Mật khẩu ngẫu nhiên phía trình duyệt: bỏ ký tự dễ nhầm, luôn có chữ hoa, chữ thường và số. */
  function randomPassword() {
    const len = Math.max(12, policy.passwordMinLength);
    const pools = ['ABCDEFGHJKMNPQRSTUVWXYZ', 'abcdefghjkmnpqrstuvwxyz', '23456789'];
    const all = pools.join('');
    const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
    const chars = pools.map((p) => p[rnd(p.length)]);
    while (chars.length < len) chars.push(all[rnd(all.length)]);
    for (let i = chars.length - 1; i > 0; i -= 1) { const j = rnd(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
    return chars.join('');
  }

  /** Hộp thoại có form. Trả về Object các trường khi bấm nút chính, null khi đóng. */
  function formDialog({ title, intro = null, fields, okText = 'Lưu', onSubmit }) {
    return new Promise((resolve) => {
      const form = el('form', { class: 'form', method: 'dialog' },
        el('h2', { class: 'mb-0' }, title), intro ? el('p', { class: 'small muted mb-0' }, intro) : null, fields,
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit', value: 'ok' }, okText), el('button', { class: 'btn', type: 'button', value: 'cancel' }, 'Hủy')));
      const dlg = el('dialog', { class: 'dialog-form' }, form);
      let result = null;
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(form));
        $$('input[type=checkbox]', form).forEach((c) => { if (c.name) data[c.name] = c.checked; });
        const btn = $('button[type=submit]', form);
        btn.disabled = true;
        try {
          const out = onSubmit ? await onSubmit(data, form) : data;
          if (out === false) return;
          result = out ?? data;
          dlg.close();
        } catch (err) { toast(err.message, 'error'); } finally { btn.disabled = false; }
      });
      $('button[value=cancel]', form).addEventListener('click', () => dlg.close());
      dlg.addEventListener('close', () => { resolve(result); dlg.remove(); });
      document.body.append(dlg);
      dlg.showModal();
      $('input, textarea, select', form)?.focus();
    });
  }

  const NAV_GROUPS = [
    ['Tổng quan', ['dashboard', 'leader']],
    ['Thí sinh', ['handoff', 'registrations', 'prospects', 'appointments', 'events', 'qr-links']],
    ['Tư vấn', ['consult', 'contact-cards']],
    ['Nội dung tuyển sinh', ['majors', 'faculties', 'admission-info', 'fees', 'roadmap', 'news', 'faq', 'survey', 'recommend', 'kb']],
    ['Dữ liệu & hệ thống', ['import', 'archive', 'staff', 'ai', 'system', 'audit']],
  ];
  const dirty = new Set();
  let publicCfg = {};
  // Đóng/tải lại trang khi còn thay đổi chưa lưu: trình duyệt hỏi lại.
  window.addEventListener('beforeunload', (e) => { if (window.admin?.isDirty()) { e.preventDefault(); e.returnValue = ''; } });
  // Form nào cán bộ đã gõ vào (trừ ô lọc/tìm kiếm) coi là "chưa lưu" cho tới khi gửi đi hoặc tab tải lại.
  document.addEventListener('input', (e) => {
    const f = e.target.closest?.('#tab form');
    if (f && !f.classList.contains('toolbar') && !f.hasAttribute('data-no-dirty') && !e.target.closest('[role="search"]')) f.dataset.dirty = '1';
  });
  document.addEventListener('submit', (e) => { if (e.target.dataset) delete e.target.dataset.dirty; }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button[data-action]');
    if (b && /save|apply|luu|cancel|reset/i.test(b.dataset.action)) { const f = b.closest('form'); if (f) delete f.dataset.dirty; }
  }, true);

  const admin = {
    user: () => user,
    can: (perm) => Boolean(user && Array.isArray(user.permissions) && user.permissions.includes(perm)),
    ROLE_LABEL,
    /** Mỗi tab: { id, title, perm, render(root), events: [WS types làm tab tự tải lại] } */
    register(tab) { tabs.push(tab); },
    async show(id) {
      const tab = tabs.find((t) => t.id === id && admin.can(t.perm)) || tabs.find((t) => admin.can(t.perm));
      if (!tab) return;
      // Đang có thay đổi chưa lưu (kéo ô sơ đồ, sửa ngành, bảng nhập liệu…): hỏi trước khi rời tab.
      if (current && tab.id !== current.id && admin.isDirty()) {
        const ok = await confirmDialog('Bạn có thay đổi chưa lưu ở tab này. Rời tab sẽ mất các thay đổi đó. Vẫn rời tab?', { okText: 'Rời tab', danger: true });
        if (!ok) return;
        dirty.clear();
      }
      current = tab;
      try { sessionStorage.setItem('hht.adminTab', tab.id); } catch { /* bỏ qua */ }
      $$('#admin-nav button').forEach((b) => (b.dataset.tab === tab.id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
      $('#tab-title').textContent = tab.title;
      const root = $('#tab');
      root.replaceChildren(el('p', { class: 'muted' }, 'Đang tải…'));
      try { await tab.render(root); } catch (e) { root.replaceChildren(el('p', { class: 'note note--stop' }, e.message)); }
    },
    reload() { dirty.clear(); return current ? admin.show(current.id) : Promise.resolve(); },
    /** Đánh dấu có thay đổi chưa lưu (key tùy ý, vd 'roadmap-layout'); markClean khi đã lưu/hủy. */
    markDirty(key) { dirty.add(key); },
    markClean(key) { if (key) dirty.delete(key); else dirty.clear(); },
    isDirty: () => dirty.size > 0 || $$('form[data-dirty="1"]').length > 0,
    /** Nhãn tiềm năng theo điểm học tập (ngưỡng ở Cấu hình: PROSPECT_HIGH_SCORE / PROSPECT_GOOD_SCORE). */
    potential(score) {
      if (score === null || score === undefined || score === '') return null;
      const n = Number(score);
      const hi = Number(publicCfg.PROSPECT_HIGH_SCORE ?? 8); const good = Number(publicCfg.PROSPECT_GOOD_SCORE ?? 6.5);
      const [label, cls] = n >= hi ? ['Tiềm năng cao', 'badge--go'] : n >= good ? ['Khá', 'badge--info'] : ['Cần tư vấn thêm', 'badge--warn'];
      return el('span', { class: `badge ${cls}`, title: `Điểm học tập ${n}/10` }, `${label} · ${n}`);
    },
    setBadge(id, n) { const b = $(`#admin-nav [data-tab="${id}"] .badge`); if (b) { b.textContent = n ? String(n) : ''; b.classList.toggle('hidden', !n); } },
    onRefresh(id, fn) { refreshers.set(id, fn); },
    table(headers, rows, empty = 'Chưa có dữ liệu') {
      return el('div', { class: 'table-wrap' }, el('table', { class: 'table' },
        el('thead', {}, el('tr', {}, headers.map((h) => el('th', {}, h)))),
        el('tbody', {}, rows.length ? rows : el('tr', {}, el('td', { colspan: String(headers.length), class: 'empty' }, empty)))));
    },
    /** Thời gian thống nhất toàn trang quản trị: "HH:mm dd/mm/yyyy" (giờ Việt Nam). */
    dt(iso) {
      if (!iso) return '';
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
      return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
    },
    /**
     * Danh sách nhắn tay (khi chưa có/không dùng tin Zalo tự động): một mẫu tin có biến {name}…, mỗi người một dòng với
     * nút Chép tin / Mở Zalo / Gọi / Đã nhắn. Mẫu tin nhớ theo trình duyệt (storeKey).
     */
    manualList({ storeKey, intro, template, items, onDone, doneLabel = 'Đã nhắn' }) {
      let tpl = template;
      try { tpl = localStorage.getItem(`hht.tpl.${storeKey}`) || template; } catch { /* bỏ qua */ }
      const fill = (t, vars) => String(t).replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
      const ta = el('textarea', { rows: '3', maxlength: '1000', 'aria-label': 'Mẫu tin nhắn' }, tpl);
      const rows = items.map((it) => {
        const preview = el('div', { class: 'small manual-msg' }, fill(tpl, it.vars));
        const done = el('button', { type: 'button', class: 'btn btn--sm btn--primary' }, it.done ? `✓ ${doneLabel}` : doneLabel);
        if (it.done) done.disabled = true;
        const copy = el('button', { type: 'button', class: 'btn btn--sm' }, 'Chép tin');
        copy.addEventListener('click', async () => {
          const text = fill(ta.value, it.vars);
          try { await navigator.clipboard.writeText(text); toast('Đã chép – dán vào Zalo', 'ok'); } catch { window.prompt('Chép tin nhắn:', text); }
        });
        done.addEventListener('click', async () => {
          done.disabled = true;
          try { await onDone?.(it); done.textContent = `✓ ${doneLabel}`; row.classList.add('is-done'); } catch (e) { toast(e.message, 'error'); done.disabled = false; }
        });
        const row = el('li', { class: `manual-row${it.done ? ' is-done' : ''}` },
          el('div', {}, el('strong', {}, it.name || it.phone), ' ', el('span', { class: 'small muted' }, it.phone), it.sub ? el('div', { class: 'tiny muted' }, it.sub) : null, preview),
          el('div', { class: 'btn-row' }, copy,
            el('a', { class: 'btn btn--sm', href: `https://zalo.me/${it.phone}`, target: '_blank', rel: 'noopener' }, 'Mở Zalo'),
            el('a', { class: 'btn btn--sm', href: `tel:${it.phone}` }, 'Gọi'), done));
        row._preview = preview; row._vars = it.vars;
        return row;
      });
      ta.addEventListener('input', () => {
        try { localStorage.setItem(`hht.tpl.${storeKey}`, ta.value); } catch { /* bỏ qua */ }
        rows.forEach((r) => { r._preview.textContent = fill(ta.value, r._vars); });
      });
      return el('div', { class: 'manual-list' },
        intro ? el('p', { class: 'small muted' }, intro) : null,
        el('label', {}, 'Mẫu tin (dùng được ', Object.keys(items[0]?.vars || {}).map((k) => `{${k}}`).join(' '), ')', ta),
        items.length ? el('ol', { class: 'manual-rows' }, rows) : el('p', { class: 'muted' }, 'Không có ai trong danh sách.'));
    },
    /** Tải file từ API có xác thực (Excel, CSV, sao lưu…). */
    async download(path, name) {
      const res = await apiClient.raw('GET', path);
      const blob = await res.blob();
      const cd = res.headers.get('Content-Disposition') || '';
      const a = el('a', { href: URL.createObjectURL(blob), download: (/filename="([^"]+)"/.exec(cd) || [])[1] || name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
    policy: () => policy,
    configField, saveConfigs, passwordInput, randomPassword, formDialog, MODEL_SUGGESTIONS,
    /** Tải danh sách tham số một lần cho các tab cài đặt. */
    async configs() { return (await apiClient.get('/api/admin/system/configs')).configs; },
  };

  /** Gợi ý tên mô hình cho mọi ô *_MODEL (thẻ datalist dùng chung). */
  document.body.append(el('datalist', { id: 'model-suggestions' }, MODEL_SUGGESTIONS.map((m) => el('option', { value: m }))),
    el('datalist', { id: 'groq-model-suggestions' }, GROQ_MODEL_SUGGESTIONS.map((m) => el('option', { value: m }))));

  async function startApp(u) {
    user = u;
    try { publicCfg = (await apiClient.get('/api/meta')).config || {}; } catch { /* dùng ngưỡng mặc định */ }
    ['#login', '#change-password', '#twofa-login', '#twofa-setup'].forEach((id) => $(id).classList.add('hidden'));
    $('#app').classList.remove('hidden');
    $('#who').textContent = `${u.fullName} · ${ROLE_LABEL[u.role] || u.role}${u.faculty ? ` – Khoa ${u.faculty}` : ''}`;
    // Menu chia nhóm; mỗi vai trò chỉ thấy tab mình có quyền, nhóm trống thì ẩn. Tab không có trong NAV_GROUPS rơi vào nhóm cuối.
    const mine = tabs.filter((t) => admin.can(t.perm));
    const placed = new Set();
    const navBtn = (t) => { placed.add(t.id); return el('button', { type: 'button', 'data-action': 'tab', 'data-tab': t.id }, t.title, el('span', { class: 'badge hidden' })); };
    const groups = NAV_GROUPS.map(([title, ids]) => [title, ids.map((id) => mine.find((t) => t.id === id)).filter(Boolean)]);
    groups[groups.length - 1][1].push(...mine.filter((t) => !NAV_GROUPS.some(([, ids]) => ids.includes(t.id))));
    $('#admin-nav').replaceChildren(...groups.filter(([, list]) => list.length).flatMap(([title, list]) => [
      groups.filter(([, l]) => l.length).length > 1 ? el('p', { class: 'admin-nav__group', role: 'presentation' }, title) : null,
      ...list.map(navBtn)].filter(Boolean)));
    let saved = null;
    try { saved = sessionStorage.getItem('hht.adminTab'); } catch { /* */ }
    await admin.show(saved || [...placed][0] || tabs[0].id);
    const ws = createWsClient({ getToken: () => apiClient.getToken() });
    ws.on('STATUS', ({ connected }) => { $('#ws-status').textContent = connected ? 'Trực tuyến' : 'Mất kết nối'; $('#ws-status').className = `badge ${connected ? 'badge--go' : 'badge--stop'}`; });
    ws.on('*', (payload, type) => {
      for (const fn of refreshers.values()) fn(type, payload);
      if (current?.events?.includes(type)) {
        clearTimeout(admin._t);
        admin._t = setTimeout(() => admin.reload(), 600); // gom nhiều sự kiện liên tiếp thành một lần tải lại
      }
    });
  }

  async function boot() {
    if (!apiClient.getToken()) { $('#login').classList.remove('hidden'); return; }
    try {
      const { user: u, policy: p } = await apiClient.get('/api/auth/me');
      if (p) policy = p;
      await continueAfterLogin(u);
    } catch {
      apiClient.setToken(null);
      $('#login').classList.remove('hidden');
    }
  }

  /** Sau khi có phiên: đổi mật khẩu bắt buộc -> cài 2 lớp bắt buộc -> vào trang. */
  async function continueAfterLogin(u) {
    if (u.mustChangePassword) { await showForcedChange(); return; }
    if (u.mustSetupTwoFactor) { await showTelegramLink({ forced: true }); return; }
    await startApp(u);
  }

  const hideAuthBoxes = () => ['#login', '#change-password', '#twofa-login', '#twofa-setup'].forEach((id) => $(id).classList.add('hidden'));
  let challenge = null;

  /** Ô chép + tải 8 mã dự phòng (chỉ hiện một lần). */
  function recoveryBlock(codes) {
    const text = `Mã dự phòng đăng nhập HHT Tuyển sinh (mỗi mã dùng 1 lần)\n${codes.join('\n')}`;
    const dl = el('a', { class: 'btn btn--sm', href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: 'ma-du-phong-hht-tuyen-sinh.txt' }, 'Tải tệp .txt');
    return el('div', {},
      el('p', { class: 'note' }, 'Lưu 8 mã dự phòng này ở nơi an toàn (in ra giấy, trình quản lý mật khẩu). Mất điện thoại thì dùng 1 mã để đăng nhập. Mã chỉ hiện MỘT LẦN.'),
      el('div', { class: 'recovery-grid' }, codes.map((c) => el('span', {}, c))),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'copy', 'data-text': codes.join('\n') }, 'Chép mã'), dl));
  }

  const DEVICE_KEY = 'hht_device_token';
  const deviceToken = () => { try { return localStorage.getItem(DEVICE_KEY) || ''; } catch { return ''; } };
  const saveDevice = (t) => { try { if (t) localStorage.setItem(DEVICE_KEY, t); } catch { /* chế độ riêng tư */ } };

  /**
   * Liên kết Telegram: mở bot bằng đường dẫn (hoặc quét QR bằng điện thoại) -> bấm Start -> trang tự nhận ra -> hiện mã dự phòng.
   * forced: màn hình toàn trang (nhóm bắt buộc); không forced: trong hộp thoại "Bảo mật tài khoản".
   */
  async function showTelegramLink({ forced = false, host = null, onDone = null } = {}) {
    const box = host || $('#twofa-setup-body');
    const link = await apiClient.post('/api/auth/telegram/link', {});
    let qr = null;
    try { qr = window.hhtQr.svg(link.deepLink, { label: 'Mã QR mở bot Telegram' }); } catch { /* không vẽ được QR vẫn bấm đường dẫn được */ }
    const status = el('p', { class: 'small muted', role: 'status' }, 'Đang chờ bạn bấm Start trong Telegram…');
    let stopped = false;
    const done = async () => {
      stopped = true;
      const r = await apiClient.post('/api/auth/recovery-codes', {});
      const finish = el('button', { class: 'btn btn--primary', type: 'button' }, forced ? 'Tôi đã lưu mã – vào trang quản trị' : 'Tôi đã lưu mã');
      finish.addEventListener('click', async () => {
        if (onDone) { onDone(); return; }
        const { user: u } = await apiClient.get('/api/auth/me');
        await startApp(u);
      });
      box.replaceChildren(el('h2', {}, 'Đã liên kết Telegram ✓'),
        el('p', { class: 'small' }, 'Từ nay đăng nhập trên máy lạ, mã xác nhận sẽ gửi vào Telegram của bạn.'),
        recoveryBlock(r.recoveryCodes), el('div', { class: 'btn-row mt-m' }, finish));
      toast('Đã liên kết Telegram', 'ok');
    };
    const started = Date.now();
    (async function poll() {
      while (!stopped && box.isConnected && Date.now() - started < link.expiresInSeconds * 1000) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          const st = await apiClient.get('/api/auth/security');
          if (st.telegramLinked && !stopped) { await done(); return; }
        } catch { /* mạng chập chờn: thử lại */ }
      }
      if (!stopped && box.isConnected) status.textContent = 'Đường dẫn đã hết hạn (10 phút). Đóng lại và bấm liên kết lần nữa.';
    })();
    box.replaceChildren(
      el(forced ? 'h1' : 'h2', {}, 'Liên kết Telegram'),
      forced ? el('p', { class: 'small' }, 'Tài khoản của bạn bắt buộc xác nhận đăng nhập qua Telegram: ai có mật khẩu mà không có Telegram của bạn cũng không vào được.') : null,
      el('ol', { class: 'small' },
        el('li', {}, 'Bấm nút bên dưới (hoặc dùng camera điện thoại quét mã QR) để mở bot ', el('strong', {}, `@${link.botUsername}`), '.'),
        el('li', {}, 'Trong Telegram bấm ', el('strong', {}, 'Bắt đầu / Start'), '.'),
        el('li', {}, 'Quay lại đây – trang tự nhận ra và hiện mã dự phòng.')),
      el('div', { class: 'twofa-qr' }, qr,
        el('div', {}, el('a', { class: 'btn btn--primary', href: link.deepLink, target: '_blank', rel: 'noopener' }, 'Mở Telegram để liên kết'),
          el('p', { class: 'tiny muted mt-s' }, 'Đường dẫn dùng 1 lần, hết hạn sau 10 phút. Không gửi cho người khác.'))),
      status,
      forced ? el('button', { class: 'btn btn--ghost btn--sm mt-s', type: 'button', 'data-action': 'logout' }, 'Đăng xuất') : null);
    if (!host) { hideAuthBoxes(); $('#app').classList.add('hidden'); $('#twofa-setup').classList.remove('hidden'); }
  }

  /** Hộp thoại "Bảo mật tài khoản": Telegram, mã dự phòng, các máy đã nhớ. */
  async function mySecurity() {
    let st = await apiClient.get('/api/auth/security');
    const body = el('div', {});
    const dlg = el('dialog', { class: 'dialog-form' }, el('div', {},
      el('div', { class: 'panel-head' }, el('h2', { class: 'mb-0' }, 'Bảo mật tài khoản'), el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-close': '' }, 'Đóng')), body));
    document.body.append(dlg);
    dlg.addEventListener('close', () => dlg.remove());
    dlg.querySelector('[data-close]').addEventListener('click', () => dlg.close());
    const pwField = () => el('label', {}, 'Mật khẩu hiện tại', el('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true }));
    const refresh = async () => { st = await apiClient.get('/api/auth/security'); render(); };
    function render() {
      if (!st.botConfigured) {
        body.replaceChildren(el('p', { class: 'note' }, 'Hệ thống chưa cấu hình bot Telegram (ALERT_TELEGRAM_BOT_TOKEN) nên chưa dùng được xác nhận đăng nhập qua Telegram. Liên hệ Quản trị.'));
        return;
      }
      const linkBtn = el('button', { class: st.telegramLinked ? 'btn btn--sm' : 'btn btn--primary', type: 'button' }, st.telegramLinked ? 'Liên kết sang Telegram khác' : 'Liên kết Telegram');
      linkBtn.addEventListener('click', () => showTelegramLink({ host: body, onDone: () => refresh().catch(() => {}) }).catch((e) => toast(e.message, 'error')));
      const parts = [
        el('p', {}, 'Xác nhận đăng nhập qua Telegram: ', st.telegramLinked ? el('span', { class: 'badge badge--go' }, `Đã liên kết${st.telegramUsername ? ` – ${st.telegramUsername}` : ''}`) : el('span', { class: 'badge badge--wait' }, 'Chưa liên kết')),
        el('p', { class: 'small muted' }, st.telegramLinked
          ? 'Đăng nhập trên máy lạ sẽ cần mã hoặc nút "Đúng là tôi" gửi vào Telegram. Có người khác đăng nhập bằng mật khẩu của bạn thì bấm "Không phải tôi" để khóa ngay.'
          : 'Liên kết để mỗi lần đăng nhập trên máy lạ cần xác nhận qua Telegram – kẻ gian biết mật khẩu cũng không vào được.'),
        el('div', { class: 'btn-row' }, linkBtn),
      ];
      if (st.telegramLinked) {
        const regen = el('button', { class: 'btn btn--sm', type: 'button' }, 'Tạo lại mã dự phòng');
        regen.addEventListener('click', () => formDialog({
          title: 'Tạo lại mã dự phòng', intro: 'Bộ mã dự phòng cũ sẽ hết hiệu lực.', fields: [pwField()], okText: 'Tạo mã mới',
          async onSubmit(d) { const r = await apiClient.post('/api/auth/recovery-codes', { password: d.password }); body.append(recoveryBlock(r.recoveryCodes)); return true; },
        }));
        const unlink = el('button', { class: 'btn btn--sm btn--danger', type: 'button' }, 'Hủy liên kết Telegram');
        unlink.addEventListener('click', () => formDialog({
          title: 'Hủy liên kết Telegram', intro: 'Sau khi hủy, chỉ cần mật khẩu là đăng nhập được (kém an toàn hơn).', fields: [pwField()], okText: 'Hủy liên kết',
          async onSubmit(d) { await apiClient.post('/api/auth/telegram/unlink', { password: d.password }); toast('Đã hủy liên kết Telegram', 'ok'); await refresh(); return true; },
        }));
        parts.push(el('h3', { class: 'mt-m mb-0' }, 'Mã dự phòng'),
          el('p', { class: 'small' }, `Còn ${st.recoveryCodesLeft} mã chưa dùng (dùng khi không mở được Telegram).${st.recoveryCodesLeft <= 2 ? ' Nên tạo bộ mã mới.' : ''}`),
          el('div', { class: 'btn-row' }, regen, st.required ? null : unlink),
          st.required ? el('p', { class: 'tiny muted' }, 'Tài khoản của bạn bắt buộc xác nhận qua Telegram nên không hủy liên kết được.') : null);
      }
      const forget = el('button', { class: 'btn btn--sm', type: 'button' }, 'Quên tất cả máy đã nhớ');
      forget.addEventListener('click', async () => {
        try { const r = await apiClient.del('/api/auth/devices'); try { localStorage.removeItem(DEVICE_KEY); } catch { /* */ } toast(`Đã quên ${r.removed} máy`, 'ok'); await refresh(); } catch (e) { toast(e.message, 'error'); }
      });
      parts.push(el('h3', { class: 'mt-m mb-0' }, 'Máy đã nhớ (không hỏi mã 30 ngày)'),
        st.trustedDevices.length
          ? el('ul', { class: 'small' }, st.trustedDevices.map((d) => el('li', {}, `${d.label || 'Thiết bị'} · IP ${d.ip || '?'} · dùng lần cuối ${admin.dt(d.last_used_at)}`)))
          : el('p', { class: 'small muted' }, 'Chưa có máy nào.'),
        st.trustedDevices.length ? el('div', { class: 'btn-row' }, forget) : null);
      body.replaceChildren(...parts);
    }
    render();
    dlg.showModal();
  }

  /** Màn hình bắt buộc đổi mật khẩu (tài khoản mới / vừa được đặt lại). */
  async function showForcedChange() {
    try { const me = await apiClient.get('/api/auth/me'); if (me.policy) policy = me.policy; } catch { /* dùng chính sách mặc định */ }
    $('#login').classList.add('hidden');
    $('#cp-hint').textContent = `Tài khoản mới hoặc vừa được đặt lại mật khẩu cần đổi mật khẩu trước khi sử dụng. Mật khẩu ít nhất ${policy.passwordMinLength} ký tự, có cả chữ và số.`;
    $('#cp-new').replaceChildren(passwordInput('newPassword', { label: 'Mật khẩu mới' }));
    $('#change-password').classList.remove('hidden');
  }

  async function changeOwnPassword() {
    await formDialog({
      title: 'Đổi mật khẩu của tôi',
      intro: 'Sau khi đổi, các thiết bị khác đang đăng nhập tài khoản này sẽ bị đăng xuất.',
      fields: [
        el('label', {}, 'Mật khẩu hiện tại', el('input', { name: 'currentPassword', type: 'password', autocomplete: 'current-password', required: true })),
        passwordInput('newPassword', { label: 'Mật khẩu mới', username: user?.username }),
        el('label', {}, 'Nhập lại mật khẩu mới', el('input', { name: 'confirm', type: 'password', autocomplete: 'new-password', required: true })),
      ],
      okText: 'Đổi mật khẩu',
      async onSubmit(d) {
        if (d.newPassword !== d.confirm) { toast('Hai lần nhập mật khẩu mới không khớp', 'error'); return false; }
        await apiClient.post('/api/auth/change-password', { currentPassword: d.currentPassword, newPassword: d.newPassword });
        toast('Đã đổi mật khẩu', 'ok');
        return true;
      },
    });
  }

  /** Bước 2: chờ bấm "Đúng là tôi" trên Telegram (hỏi máy chủ 2 giây/lần) hoặc nhập mã. */
  function showTelegramStep(res) {
    challenge = res.challenge;
    hideAuthBoxes();
    $('#twofa-login').classList.remove('hidden');
    $('#tg-login-hint').replaceChildren(res.telegramSent === false
      ? el('span', { class: 'badge badge--stop' }, 'Không gửi được tin vào Telegram lúc này. Hãy nhập 1 mã dự phòng, hoặc thử đăng nhập lại sau ít phút.')
      : el('span', {}, `Đã gửi mã 6 số vào Telegram${res.telegramUsername ? ` (${res.telegramUsername})` : ''}. Bấm `, el('strong', {}, '"✅ Đúng là tôi"'), ' trong Telegram – trang tự vào – hoặc nhập mã bên dưới.'));
    const wait = $('#tg-login-wait');
    const input = $('#twofa-login input[name=code]');
    input.value = ''; input.focus();
    const mine = challenge;
    const until = Date.now() + (res.expiresInSeconds || 300) * 1000;
    (async function poll() {
      while (challenge === mine && Date.now() < until) {
        wait.textContent = `Đang chờ xác nhận… (còn ${Math.max(0, Math.ceil((until - Date.now()) / 60000))} phút)`;
        await new Promise((r) => setTimeout(r, 2000));
        if (challenge !== mine) return;
        try {
          const r = await apiClient.post('/api/auth/challenge-status', { challenge: mine });
          if (challenge !== mine) return;
          if (r.token) { challenge = null; await afterToken(r); return; }
          if (r.denied) { challenge = null; hideAuthBoxes(); $('#login').classList.remove('hidden'); toast('Lần đăng nhập này đã bị chặn từ Telegram và tài khoản tạm khóa.', 'error'); return; }
          if (r.expired) break;
        } catch { /* mạng chập chờn: thử lại */ }
      }
      if (challenge === mine) { wait.textContent = 'Mã đã hết hạn. Bấm "Đăng nhập lại từ đầu".'; }
    })();
  }

  async function afterToken(res) {
    if (res.deviceToken) saveDevice(res.deviceToken);
    apiClient.setToken(res.token);
    const me = await apiClient.get('/api/auth/me').catch(() => null);
    if (me?.policy) policy = me.policy;
    await continueAfterLogin(me?.user || res.user);
  }

  // Phiên hết hạn giữa chừng (bỏ máy quá lâu) -> về màn hình đăng nhập; bị yêu cầu bật 2 lớp -> màn hình cài đặt.
  let authHandling = false;
  window.addEventListener('hht:auth', async (e) => {
    if (authHandling) return;
    authHandling = true;
    try {
      if (e.detail.code === 'MUST_SETUP_2FA') {
        if ($('#twofa-setup').classList.contains('hidden')) await showTelegramLink({ forced: true });
      } else if (e.detail.status === 401 && !$('#app').classList.contains('hidden')) {
        $('#app').classList.add('hidden');
        hideAuthBoxes();
        $('#login').classList.remove('hidden');
        toast('Phiên đăng nhập đã hết hạn (lâu không thao tác). Vui lòng đăng nhập lại.', 'error');
      }
    } catch (err) { toast(err.message, 'error'); } finally { authHandling = false; }
  });

  actionDelegate.register({
    async login(form) {
      try {
        const d = Object.fromEntries(new FormData(form));
        const res = await apiClient.post('/api/auth/login', { username: d.username, password: d.password, remember: d.remember === 'on', deviceToken: deviceToken() || undefined });
        if (res.twoFactorRequired) { showTelegramStep(res); return; }
        await afterToken(res);
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'login-2fa'(form) {
      try {
        const res = await apiClient.post('/api/auth/login/2fa', { challenge, code: form.code.value.trim() });
        challenge = null;
        if (res.recoveryCodesLeft !== undefined) toast(`Đã dùng 1 mã dự phòng, còn ${res.recoveryCodesLeft} mã. Vào "Bảo mật tài khoản" để tạo bộ mã mới nếu sắp hết.`, 'ok');
        await afterToken(res);
      } catch (e) {
        toast(e.message, 'error');
        if (e.status === 423 || e.status === 403 || /hết hạn|quá nhiều/.test(e.message)) { challenge = null; hideAuthBoxes(); $('#login').classList.remove('hidden'); }
      }
    },
    'login-restart'() { challenge = null; hideAuthBoxes(); $('#login').classList.remove('hidden'); },
    async 'my-security'() { try { await mySecurity(); } catch (e) { toast(e.message, 'error'); } },
    async 'change-password'(form) {
      const d = Object.fromEntries(new FormData(form));
      if (d.newPassword !== d.confirm) { toast('Hai lần nhập mật khẩu mới không khớp', 'error'); return; }
      try {
        await apiClient.post('/api/auth/change-password', { currentPassword: d.currentPassword, newPassword: d.newPassword });
        toast('Đã đổi mật khẩu', 'ok');
        const { user: u } = await apiClient.get('/api/auth/me');
        await continueAfterLogin(u);
      } catch (e) { toast(e.message, 'error'); }
    },
    'my-password': changeOwnPassword,
    'pw-toggle'(b) {
      const input = b.parentElement.querySelector('input');
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      b.textContent = show ? 'Ẩn' : 'Hiện';
    },
    'pw-generate'(b) {
      const input = b.parentElement.querySelector('input');
      input.value = randomPassword();
      input.type = 'text';
      b.parentElement.querySelector('[data-action="pw-toggle"]').textContent = 'Ẩn';
      input.dispatchEvent(new Event('input'));
      const form = b.closest('form');
      const confirm = form?.querySelector('input[name="confirm"]');
      if (confirm) confirm.value = input.value;
    },
    async copy(b) {
      try { await navigator.clipboard.writeText(b.dataset.text); toast('Đã chép vào bộ nhớ tạm', 'ok'); } catch { toast('Trình duyệt không cho chép, hãy bôi đen và chép thủ công', 'error'); }
    },
    async logout() {
      await apiClient.post('/api/auth/logout').catch(() => {});
      apiClient.setToken(null);
      location.reload();
    },
    tab: (b) => admin.show(b.dataset.tab),
  });

  window.admin = admin;
  window.adminBoot = boot;
})();
