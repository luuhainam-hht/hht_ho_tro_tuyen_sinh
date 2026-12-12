/**
 * Tab "Lịch hẹn nộp hồ sơ":
 *  - Theo ngày: công suất các ngày tới (báo vàng khi sắp đầy, đỏ khi đủ), giới hạn hồ sơ riêng từng ngày, lịch hẹn và khung giờ của ngày.
 *  - Danh sách lịch hẹn: lọc khoảng ngày, trạng thái, ngành, từ khóa; phân trang; xuất Excel / CSV (kèm lịch sử thay đổi).
 *  - Cài đặt (Phòng Tuyển sinh): giới hạn hồ sơ mỗi ngày, ngưỡng báo vàng, khung giờ, bắt buộc OTP…
 */
(function () {
  'use strict';
  const STATUS = { BOOKED: ['Đã đặt', 'badge--wait'], CHECKED_IN: ['Đã đến', 'badge--go'], COMPLETED: ['Đã nộp', 'badge--go'], CANCELLED: ['Đã hủy', ''], NO_SHOW: ['Vắng', 'badge--stop'] };
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const VIEWS = [['DAY', 'Theo ngày'], ['LIST', 'Danh sách lịch hẹn'], ['SETTINGS', 'Cài đặt giới hạn & OTP']];
  let listCache = null;

  function lookupBar() {
    return [el('form', { class: 'toolbar', 'data-action': 'appt-checkin-code' },
      el('label', {}, 'Check-in bằng mã hẹn', el('input', { name: 'code', id: 'appt-code', placeholder: 'HS-XXXX-XXXX', class: 'upper', autocomplete: 'off' })),
      el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Tra cứu'),
      el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'appt-scan' }, 'Quét QR')),
    el('div', { id: 'appt-lookup' })];
  }
  const who = (a) => [el('strong', {}, a.contact_name || '–'), el('div', { class: 'muted' }, [a.contact_phone, a.phone_verified ? '✓ đã xác thực' : null].filter(Boolean).join(' · ')),
    a.contact_email ? el('div', { class: 'muted' }, a.contact_email) : null, a.contact_address ? el('div', { class: 'tiny muted' }, a.contact_address) : null, admin.potential(a.academic_score)];
  /** Giấy còn thiếu: gọn thành "Thiếu N giấy", bấm để xem danh sách. */
  function missingCell(a) {
    const miss = a.checklist_snapshot?.missingMandatory || [];
    if (!miss.length) return el('span', { class: 'badge badge--go' }, 'Đủ');
    return el('details', {}, el('summary', {}, el('span', { class: 'badge badge--stop' }, `Thiếu ${miss.length} giấy`)), el('ul', { class: 'diff-list' }, miss.map((m) => el('li', {}, m.title))));
  }
  const actBtn = (a) => (a.status === 'BOOKED' ? el('button', { class: 'btn btn--sm', 'data-action': 'appt-act', 'data-code': a.code, 'data-op': 'check-in' }, 'Check-in')
    : a.status === 'CHECKED_IN' ? el('button', { class: 'btn btn--sm btn--primary', 'data-action': 'appt-act', 'data-code': a.code, 'data-op': 'complete' }, 'Đã nhận hồ sơ') : null);

  async function dayView(root) {
    const date = root.dataset.apptDate || today();
    const [day, cal] = await Promise.all([apiClient.get(`/api/admin/appointments/day?date=${date}`), apiClient.get('/api/admin/appointments/calendar')]);
    const holidays = new Set(cal.holidays.map((h) => h.day));
    const canConfig = admin.can('APPOINTMENT_CONFIG');
    const lim = day.dailyLimit;
    const left = lim === null ? null : Math.max(0, lim - day.booked);
    return [
      lookupBar(),
      el('h3', {}, 'Công suất các ngày tới'),
      el('p', { class: 'small muted' }, cal.defaultDailyLimit ? `Giới hạn chung: ${cal.defaultDailyLimit} hồ sơ/ngày. ` : 'Chưa đặt giới hạn hồ sơ/ngày (chỉ giới hạn theo sức chứa khung giờ). ',
        el('span', { class: 'badge badge--warn' }, 'Vàng'), ` = còn ≤ ${cal.warnAt} chỗ, `, el('span', { class: 'badge badge--stop' }, 'Đỏ'), ' = đã đủ.'),
      el('div', { class: 'choice-grid mb-m' }, cal.days.map((d) => {
        const pct = d.max ? Math.min(100, Math.round((d.booked / d.max) * 100)) : 0;
        const fill = el('span'); fill.style.width = `${pct}%`;
        return el('button', { class: `choice day-card ${holidays.has(d.date) ? '' : d.full ? 'choice--full' : d.warn ? 'choice--warn' : ''}`, 'data-action': 'appt-day', 'data-value': d.date, 'aria-pressed': String(d.date === date) },
          `${hht.weekday(d.date)}, ${hht.fmtDate(d.date)}`,
          el('small', {}, holidays.has(d.date) ? 'Ngày nghỉ' : `${d.booked}/${d.max} hồ sơ${d.dayOverride !== null ? ' · riêng' : ''}`),
          holidays.has(d.date) ? null : el('small', {}, d.full ? 'Đã đủ' : `Còn ${d.remaining} chỗ`),
          el('span', { class: 'bar-mini' }, fill));
      })),
      el('div', { class: 'day-limit-box' },
        el('div', {}, el('strong', {}, `Ngày ${hht.fmtDate(date)}: `), `${day.booked} hồ sơ`, lim !== null ? ` / giới hạn ${lim}` : ' (không giới hạn theo ngày)',
          ' ', left !== null ? (left === 0 ? el('span', { class: 'badge badge--stop' }, 'Đã đủ') : left <= day.warnAt ? el('span', { class: 'badge badge--warn' }, `Còn ${left} chỗ`) : el('span', { class: 'badge badge--go' }, `Còn ${left} chỗ`)) : null),
        canConfig ? el('form', { class: 'btn-row', 'data-action': 'day-limit-save', 'data-day': date },
          el('label', {}, 'Giới hạn hồ sơ riêng ngày này', el('input', { name: 'max', type: 'number', min: '0', max: '100000', value: day.dayOverride ?? '', placeholder: lim !== null && day.dayOverride === null ? `Đang theo chung: ${lim}` : 'Để trống = theo giới hạn chung' })),
          el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lưu'),
          day.dayOverride !== null ? el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'day-limit-clear', 'data-day': date }, 'Bỏ giới hạn riêng') : null) : null),
      el('div', { class: 'grid-2' },
        el('section', {}, el('h3', {}, `Lịch hẹn ngày ${hht.fmtDate(date)} (${day.appointments.length})`),
          admin.table(['Giờ', 'Mã', 'Thí sinh', 'Giấy thiếu', 'Trạng thái', ''], day.appointments.map((a) => el('tr', {},
            el('td', {}, a.start_time), el('td', {}, a.code),
            el('td', { class: 'small' }, who(a), a.major_name ? el('div', { class: 'tiny' }, a.major_name) : null),
            el('td', { class: 'small' }, missingCell(a)),
            el('td', {}, el('span', { class: `badge ${STATUS[a.status][1]}` }, STATUS[a.status][0])),
            el('td', {}, actBtn(a)))), 'Chưa có lịch hẹn')),
        el('section', {}, el('h3', {}, 'Khung giờ'),
          admin.table(['Giờ', 'Đã đặt', 'Sức chứa', ''], day.slots.map((s) => el('tr', {},
            el('td', {}, `${s.start_time}–${s.end_time}`), el('td', {}, String(s.booked_count)),
            el('td', {}, el('input', { type: 'number', min: String(s.booked_count), max: '1000', value: String(s.capacity), 'data-slot': s.id, class: 'slot-cap' })),
            el('td', {}, el('button', { class: 'btn btn--sm', 'data-action': 'slot-toggle', 'data-id': s.id, 'data-closed': String(s.is_closed), 'data-booked': s.booked_count }, s.is_closed ? 'Mở lại' : 'Đóng khung')))), 'Ngày này không có khung giờ (ngày nghỉ hoặc chưa tạo)'),
          el('div', { class: 'btn-row mt-s' },
            el('button', { class: 'btn btn--sm', 'data-action': 'holiday', 'data-day': date }, 'Đặt làm ngày nghỉ'),
            el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'holiday-remove', 'data-day': date }, 'Bỏ ngày nghỉ'),
            el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'gen-slots' }, 'Tạo khung giờ còn thiếu')))),
    ];
  }

  function listQuery(st, extra = {}) {
    const q = new URLSearchParams();
    for (const k of ['from', 'to', 'status', 'q', 'majorCode']) if (st[k]) q.set(k, st[k]);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    return q;
  }

  async function listView(root) {
    const st = root._apptList || (root._apptList = { from: addDays(today(), -30), to: addDays(today(), 14), page: 1 });
    const r = await apiClient.get(`/api/admin/appointments/list?${listQuery(st, { page: st.page, size: 50 })}`);
    listCache = r;
    const pages = Math.max(1, Math.ceil(r.total / r.size));
    const c = r.counts;
    return [
      el('form', { class: 'toolbar', 'data-action': 'appt-list-filter' },
        el('label', {}, 'Ngày hẹn từ', el('input', { type: 'date', name: 'from', value: st.from })),
        el('label', {}, 'đến', el('input', { type: 'date', name: 'to', value: st.to })),
        el('label', {}, 'Trạng thái', el('select', { name: 'status' }, el('option', { value: '' }, 'Tất cả'),
          Object.entries(STATUS).map(([k, [v]]) => el('option', { value: k, selected: k === st.status }, v)))),
        el('label', { class: 'grow' }, 'Tìm', el('input', { name: 'q', value: st.q || '', placeholder: 'Mã hẹn, họ tên, SĐT, email' })),
        el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lọc'),
        el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'appt-export', 'data-format': 'xlsx' }, 'Xuất Excel'),
        el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'appt-export', 'data-format': 'csv' }, 'Xuất CSV')),
      el('div', { class: 'kpi-row' },
        [['Tổng', c.n], ['Đã đặt', c.booked], ['Đã đến', c.checked_in], ['Đã nộp hồ sơ', c.completed], ['Đã hủy', c.cancelled], ['Vắng', c.no_show]]
          .map(([k, v]) => el('div', { class: 'kpi' }, el('small', {}, k), el('strong', {}, String(v ?? 0))))),
      admin.table(['Ngày hẹn', 'Mã', 'Thí sinh', 'Ngành', 'Trạng thái', 'Đặt lúc', 'Cập nhật', ''], r.items.map((a) => el('tr', {},
        el('td', { class: 'small nowrap' }, el('strong', {}, hht.fmtDate(a.slot_date)), el('div', { class: 'muted' }, `${a.start_time}–${a.end_time}`)),
        el('td', { class: 'small' }, a.code, a.reschedule_count ? el('div', { class: 'tiny muted' }, `đổi lịch ${a.reschedule_count} lần`) : null,
          a.remind_status === 'SENT' ? el('div', { class: 'tiny muted' }, `🔔 đã nhắc qua ${a.remind_channel === 'ZALO' ? 'Zalo' : 'SMS'}`) : null,
          a.remind_status === 'FAILED' ? el('div', { class: 'tiny', title: a.remind_error || '' }, '🔕 nhắc lịch lỗi') : null),
        el('td', { class: 'small' }, who(a)),
        el('td', { class: 'small' }, a.major_name || '–', el('div', { class: 'mt-xs' }, missingCell(a))),
        el('td', {}, el('span', { class: `badge ${STATUS[a.status][1]}` }, STATUS[a.status][0])),
        el('td', { class: 'small audit-time' }, admin.dt(a.created_at)),
        el('td', { class: 'small audit-time' }, a.completed_at ? `Nộp ${admin.dt(a.completed_at)}` : a.checked_in_at ? `Đến ${admin.dt(a.checked_in_at)}` : a.cancelled_at ? `Hủy ${admin.dt(a.cancelled_at)}` : ''),
        el('td', {}, el('div', { class: 'btn-row nowrap' }, actBtn(a), el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'appt-detail', 'data-code': a.code }, 'Chi tiết'))))), 'Không có lịch hẹn trong khoảng đã chọn'),
      el('div', { class: 'pager' }, el('span', { class: 'muted' }, `${r.total} lịch hẹn · trang ${r.page}/${pages}`),
        el('button', { class: 'btn btn--sm', 'data-action': 'appt-page', 'data-p': String(r.page - 1), disabled: r.page <= 1 }, '‹ Trước'),
        el('button', { class: 'btn btn--sm', 'data-action': 'appt-page', 'data-p': String(r.page + 1), disabled: r.page >= pages }, 'Sau ›')),
    ];
  }

  async function settingsView() {
    const { configs } = await apiClient.get('/api/admin/appointments/settings');
    return [
      el('section', { class: 'panel settings' }, el('h3', { class: 'mb-0' }, 'Giới hạn hồ sơ, cảnh báo và xác thực'),
        el('p', { class: 'hint' }, 'Giới hạn hồ sơ mỗi ngày áp dụng cho mọi ngày; đặt riêng từng ngày ở mục "Theo ngày". Khi số chỗ còn lại ≤ ngưỡng báo vàng, trang đặt lịch hiện nhãn vàng "Sắp đầy – còn N chỗ".'),
        el('form', { class: 'settings-form', 'data-action': 'appt-settings-save' }, configs.map(admin.configField),
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu cài đặt')))),
    ];
  }

  admin.register({
    id: 'appointments', title: 'Lịch hẹn nộp hồ sơ', perm: 'APPOINTMENT_MANAGE',
    events: ['APPOINTMENT_BOOKED', 'APPOINTMENT_CANCELLED', 'APPOINTMENT_RESCHEDULED', 'APPOINTMENT_CHECKED_IN', 'APPOINTMENT_COMPLETED', 'APPOINTMENT_DAY_LIMIT'],
    async render(root) {
      const view = root.dataset.apptView || 'DAY';
      const views = VIEWS.filter(([k]) => k !== 'SETTINGS' || admin.can('APPOINTMENT_CONFIG'));
      const body = view === 'LIST' ? await listView(root) : view === 'SETTINGS' ? await settingsView() : await dayView(root);
      root.replaceChildren(
        el('div', { class: 'subtabs', role: 'tablist' }, views.map(([k, label]) => el('button', {
          class: `btn btn--sm ${k === view ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(k === view), 'data-action': 'appt-view', 'data-value': k,
        }, label))),
        body);
      $$('.slot-cap', root).forEach((inp) => inp.addEventListener('change', () => apiClient.put(`/api/admin/appointments/slots/${inp.dataset.slot}`, { capacity: Number(inp.value) })
        .then(() => toast('Đã đổi sức chứa', 'ok')).catch((e) => { toast(e.message, 'error'); admin.reload(); })));
    },
  });

  /** Tra cứu cho check-in: nhận cả mã gõ tay lẫn nội dung QR (URL /hen.html?code=…). */
  async function lookupCode(raw, target = '#appt-lookup') {
    const code = hhtQr.extractCode(raw) || String(raw || '').trim();
    try {
      const a = await apiClient.get(`/api/admin/appointments/lookup/${encodeURIComponent(code)}`);
      const box = el('div', { class: 'panel mb-m' },
        el('strong', {}, `${a.code} · ${STATUS[a.status][0]}`),
        el('p', { class: 'small mb-0' }, `${hht.fmtDate(a.date)} ${a.startTime}–${a.endTime} · ${a.audienceLabel}${a.majorName ? ` · ${a.majorName}` : ''}`),
        el('p', { class: 'small' }, [a.contactName, a.contactPhone && `${a.contactPhone}${a.phoneVerified ? ' (đã xác thực OTP)' : ''}`, a.contactEmail, a.contactAddress && `Thường trú: ${a.contactAddress}`].filter(Boolean).join(' · ')),
        (a.checklist.missingMandatory || []).length ? el('p', { class: 'note note--stop small' }, `Thiếu: ${a.checklist.missingMandatory.map((m) => m.title).join(', ')}`) : null,
        a.history?.length ? el('ul', { class: 'diff-list mb-m' }, a.history.map((h) => el('li', {}, `${admin.dt(h.at)} – ${h.kind === 'RESCHEDULED' ? 'Đổi lịch' : STATUS[h.to]?.[0] || h.to}${h.byStaff ? ' (cán bộ)' : ''}`))) : null,
        el('div', { class: 'btn-row' },
          a.status === 'BOOKED' ? el('button', { class: 'btn btn--primary btn--sm', 'data-action': 'appt-act', 'data-code': a.code, 'data-op': 'check-in' }, 'Check-in') : null,
          a.status === 'CHECKED_IN' ? el('button', { class: 'btn btn--primary btn--sm', 'data-action': 'appt-act', 'data-code': a.code, 'data-op': 'complete' }, 'Đã nhận hồ sơ') : null,
          a.status === 'BOOKED' ? el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'appt-act', 'data-code': a.code, 'data-op': 'cancel', 'data-confirm': '1' }, 'Hủy lịch') : null));
      if ($(target)) $(target).replaceChildren(box);
      return box;
    } catch (e) { if ($(target)) $(target).replaceChildren(); toast(e.message, 'error'); return null; }
  }

  async function download(path, name) {
    const res = await apiClient.raw('GET', path);
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const a = el('a', { href: URL.createObjectURL(blob), download: (/filename="([^"]+)"/.exec(cd) || [])[1] || name });
    document.body.append(a); a.click(); a.remove();
  }

  const refresh = (msg) => () => { toast(msg, 'ok'); admin.reload(); };
  actionDelegate.register({
    'appt-view': (b) => { $('#tab').dataset.apptView = b.dataset.value; admin.reload(); },
    'appt-day': (b) => { $('#tab').dataset.apptDate = b.dataset.value; admin.reload(); },
    'appt-checkin-code': (f) => lookupCode(f.code.value),
    async 'appt-scan'() {
      const code = await hhtQr.scan({ title: 'Quét QR phiếu hẹn để check-in' });
      if (code) { $('#appt-code').value = code; await lookupCode(code); }
    },
    async 'appt-act'(b) {
      if (b.dataset.confirm && !(await confirmDialog(`Hủy lịch hẹn ${b.dataset.code}?`, { okText: 'Hủy lịch', danger: true }))) return;
      apiClient.post(`/api/admin/appointments/${b.dataset.code}/${b.dataset.op}`, {}).then(refresh('Đã cập nhật')).catch((e) => toast(e.message, 'error'));
    },
    async 'appt-detail'(b) {
      const box = await lookupCode(b.dataset.code, null);
      if (!box) return;
      const dlg = el('dialog', { class: 'dialog-form' }, box, el('div', { class: 'btn-row' }, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Đóng')));
      dlg.addEventListener('close', () => dlg.remove());
      document.body.append(dlg); dlg.showModal();
    },
    'appt-list-filter'(f) {
      const fd = new FormData(f);
      $('#tab')._apptList = { from: fd.get('from'), to: fd.get('to'), status: fd.get('status'), q: fd.get('q'), page: 1 };
      admin.reload();
    },
    'appt-page'(b) { $('#tab')._apptList.page = Number(b.dataset.p); admin.reload(); },
    async 'appt-export'(b) {
      const st = $('#tab')._apptList || {};
      b.disabled = true;
      try { await download(`/api/admin/appointments/export?${listQuery(st, { format: b.dataset.format })}`, `lich-hen.${b.dataset.format}`); toast('Đã xuất file', 'ok'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    async 'day-limit-save'(f) {
      const v = f.max.value.trim();
      try { await apiClient.put(`/api/admin/appointments/day-limits/${f.dataset.day}`, { max: v === '' ? null : Number(v) }); toast(v === '' ? 'Đã bỏ giới hạn riêng' : `Đã đặt giới hạn ${v} hồ sơ`, 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    'day-limit-clear': (b) => apiClient.put(`/api/admin/appointments/day-limits/${b.dataset.day}`, { max: null }).then(refresh('Đã bỏ giới hạn riêng')).catch((e) => toast(e.message, 'error')),
    async 'appt-settings-save'(form) {
      const changed = $$('[data-config]', form).filter((i) => (i.type === 'checkbox' ? String(i.checked) : i.value.trim()) !== i.dataset.initial);
      if (!changed.length) { toast('Chưa có thay đổi nào', 'info'); return; }
      for (const inp of changed) {
        try {
          const r = await apiClient.put(`/api/admin/appointments/settings/${inp.dataset.config}`, { value: inp.type === 'checkbox' ? String(inp.checked) : inp.value.trim() });
          inp.dataset.initial = r.config.value;
        } catch (e) { inp.focus(); toast(e.message, 'error'); return; }
      }
      toast(`Đã lưu ${changed.length} thay đổi`, 'ok');
    },
    async 'slot-toggle'(b) {
      const closing = b.dataset.closed !== 'true';
      if (closing && Number(b.dataset.booked) > 0 && !(await confirmDialog(`Khung này đã có ${b.dataset.booked} lịch hẹn. Đóng khung không hủy các lịch đó – cần liên hệ thí sinh để đổi lịch. Tiếp tục?`, { okText: 'Đóng khung', danger: true }))) return;
      apiClient.put(`/api/admin/appointments/slots/${b.dataset.id}`, { isClosed: closing }).then(refresh(closing ? 'Đã đóng khung' : 'Đã mở lại')).catch((e) => toast(e.message, 'error'));
    },
    async holiday(b) {
      if (!(await confirmDialog(`Đặt ngày ${hht.fmtDate(b.dataset.day)} là ngày nghỉ? Thí sinh sẽ không đặt được lịch mới ngày này.`, { okText: 'Đặt ngày nghỉ' }))) return;
      const r = await apiClient.post('/api/admin/appointments/holidays', { day: b.dataset.day, reason: 'Nghỉ' }).catch((e) => { toast(e.message, 'error'); });
      if (r) { toast(r.affectedBookings ? `Đã đặt ngày nghỉ. ${r.affectedBookings} lịch đã đặt cần liên hệ đổi.` : 'Đã đặt ngày nghỉ', 'ok'); admin.reload(); }
    },
    'holiday-remove': (b) => apiClient.post('/api/admin/appointments/holidays', { day: b.dataset.day, remove: true }).then(refresh('Đã bỏ ngày nghỉ')).catch((e) => toast(e.message, 'error')),
    'gen-slots': () => apiClient.post('/api/admin/appointments/generate-slots', {}).then((r) => { toast(`Đã tạo ${r.created} khung`, 'ok'); admin.reload(); }).catch((e) => toast(e.message, 'error')),
  });
})();
