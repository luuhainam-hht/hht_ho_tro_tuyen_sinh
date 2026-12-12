/**
 * Tab "Sự kiện tuyển sinh": Ngày hội tư vấn, tham quan Trường, tư vấn trực tuyến.
 * Thêm/sửa (bản nháp -> công bố -> đóng/hủy), xem người đăng ký, điểm danh, xuất CSV.
 */
(function () {
  'use strict';

  const STATUS_CLS = { DRAFT: '', PUBLISHED: 'badge--go', CLOSED: 'badge--warn', CANCELLED: 'badge--stop' };
  /** ISO -> giá trị ô datetime-local theo giờ Việt Nam. */
  function toLocalInput(iso) {
    if (!iso) return '';
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }
  const fromLocalInput = (v) => (v ? `${v}:00+07:00` : null);
  let meta = { kinds: {}, statuses: {} };

  function form(e = {}) {
    return el('form', { class: 'panel form mt-m', 'data-action': 'ev-save', 'data-id': e.id || '' },
      el('h3', {}, e.id ? `Sửa: ${e.title}` : 'Thêm sự kiện'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Tên sự kiện *', el('input', { name: 'title', required: true, maxlength: '200', value: e.title || '', placeholder: 'VD: Ngày hội tư vấn tuyển sinh 2027' })),
        el('label', {}, 'Loại', el('select', { name: 'kind' }, Object.entries(meta.kinds).map(([k, l]) => el('option', { value: k, selected: k === (e.kind || 'OPEN_DAY') }, l)))),
        el('label', {}, 'Bắt đầu *', el('input', { name: 'startsAt', type: 'datetime-local', required: true, value: toLocalInput(e.starts_at) })),
        el('label', {}, 'Kết thúc', el('input', { name: 'endsAt', type: 'datetime-local', value: toLocalInput(e.ends_at) })),
        el('label', {}, 'Địa điểm / đường dẫn họp', el('input', { name: 'location', maxlength: '300', value: e.location || '', placeholder: 'Hội trường A, cơ sở 1 – hoặc link Zoom/Meet' })),
        el('label', {}, 'Số chỗ (để trống = không giới hạn)', el('input', { name: 'capacity', type: 'number', min: '1', value: e.capacity || '' })),
        el('label', {}, 'Trạng thái', el('select', { name: 'status' }, Object.entries(meta.statuses).map(([k, l]) => el('option', { value: k, selected: k === (e.status || 'DRAFT') }, l))))),
      el('label', {}, 'Mô tả (chương trình, cần mang gì…)', el('textarea', { name: 'description', rows: '4', maxlength: '4000' }, e.description || '')),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, 'Lưu'),
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'ev-cancel' }, 'Đóng')),
      el('p', { class: 'tiny muted' }, 'Chỉ sự kiện "Đang nhận đăng ký" hiện trên trang Sự kiện. Chiều hôm trước, người đăng ký nhận tin nhắc (Zalo nếu có mẫu ZALO_ZNS_EVENT_TEMPLATE_ID, không thì SMS).'));
  }

  admin.register({
    id: 'events', title: 'Sự kiện tuyển sinh', perm: 'EVENT_MANAGE', events: ['EVENT_REGISTERED', 'EVENTS_UPDATED'],
    async render(root) {
      const [data, due] = await Promise.all([apiClient.get('/api/admin/events'), apiClient.get('/api/admin/events/remind-due').catch(() => ({ items: [], autoOn: false }))]);
      meta = { kinds: data.kinds, statuses: data.statuses };
      root._events = data.items;
      root.replaceChildren(
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', 'data-action': 'ev-new' }, '+ Thêm sự kiện'),
          el('a', { class: 'btn btn--sm', href: '/su-kien.html', target: '_blank', rel: 'noopener' }, 'Xem trang Sự kiện')),
        due.items.length ? el('details', { class: 'panel mt-m', open: !due.autoOn && due.items.some((x) => !x.reminded_at) },
          el('summary', {}, el('strong', {}, `Cần nhắc lịch: ${due.items.filter((x) => !x.reminded_at).length}/${due.items.length} người (sự kiện hôm nay và ngày mai)`), ' ',
            due.autoOn ? el('span', { class: 'badge badge--go' }, 'Hệ thống tự nhắc') : el('span', { class: 'badge badge--warn' }, 'Chưa có tin tự động – nhắc tay')),
          admin.manualList({
            storeKey: 'event-remind',
            intro: due.autoOn ? 'Hệ thống tự gửi tin nhắc chiều hôm trước. Danh sách này để nhắc lại người chưa nhận được (tin lỗi) hoặc gọi xác nhận.'
              : 'Chưa cấu hình mẫu Zalo nhắc sự kiện (Cấu hình › Tin nhắn Zalo) hay cổng SMS, nên hệ thống không tự nhắc. Chép tin rồi nhắn Zalo cho từng người, bấm "Đã nhắc".',
            template: 'Chào {name}, Trường Cao đẳng Công nghệ cao Hà Nội nhắc em tham dự {title} lúc {time} ngày {date} tại {location}. Hẹn gặp em!',
            doneLabel: 'Đã nhắc',
            items: due.items.map((r) => ({ id: r.id, phone: r.phone, name: r.full_name, done: Boolean(r.reminded_at), sub: `${r.title} · ${r.time} ${r.date} · ${r.guests} người`,
              vars: { name: r.full_name || 'em', title: r.title, time: r.time, date: r.date, location: r.location || 'Trường' } })),
            onDone: (it) => apiClient.put(`/api/admin/events/registrations/${it.id}/reminded`, {}),
          })) : null,
        el('div', { id: 'ev-form' }),
        admin.table(['Thời gian', 'Sự kiện', 'Trạng thái', 'Đăng ký', ''], data.items.map((e) => el('tr', {},
          el('td', { class: 'small nowrap' }, admin.dt(e.starts_at)),
          el('td', {}, el('strong', {}, e.title), el('div', { class: 'tiny muted' }, `${meta.kinds[e.kind]}${e.location ? ` · ${e.location}` : ''}`)),
          el('td', {}, el('span', { class: `badge ${STATUS_CLS[e.status]}` }, meta.statuses[e.status])),
          el('td', { class: 'small' }, `${e.registrations} lượt · ${e.taken}${e.capacity ? `/${e.capacity}` : ''} người`, e.attended ? el('div', { class: 'tiny muted' }, `${e.attended} đã tham dự`) : null),
          el('td', {}, el('div', { class: 'btn-row' },
            el('button', { class: 'btn btn--sm', 'data-action': 'ev-edit', 'data-id': e.id }, 'Sửa'),
            el('button', { class: 'btn btn--sm', 'data-action': 'ev-regs', 'data-id': e.id }, 'Người đăng ký'),
            e.registrations ? null : el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'ev-del', 'data-id': e.id }, 'Xóa'))))), 'Chưa có sự kiện nào'),
        el('div', { id: 'ev-regs' }));
    },
  });

  actionDelegate.register({
    'ev-new'() { $('#ev-form').replaceChildren(form()); },
    'ev-cancel'() { $('#ev-form').replaceChildren(); },
    'ev-edit'(b) { const e = ($('#tab')._events || []).find((x) => String(x.id) === b.dataset.id); if (e) { $('#ev-form').replaceChildren(form(e)); $('#ev-form').scrollIntoView({ behavior: 'smooth' }); } },
    async 'ev-save'(f) {
      const body = {
        title: f.title.value.trim(), kind: f.kind.value, startsAt: fromLocalInput(f.startsAt.value), endsAt: fromLocalInput(f.endsAt.value),
        location: f.location.value.trim(), capacity: f.capacity.value ? Number(f.capacity.value) : null, status: f.status.value, description: f.description.value,
      };
      try {
        if (f.dataset.id) await apiClient.put(`/api/admin/events/${f.dataset.id}`, body); else await apiClient.post('/api/admin/events', body);
        toast('Đã lưu sự kiện', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'ev-del'(b) {
      if (!(await confirmDialog('Xóa sự kiện này?', { okText: 'Xóa', danger: true }))) return;
      try { await apiClient.del(`/api/admin/events/${b.dataset.id}`); toast('Đã xóa', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'ev-regs'(b) {
      const id = b.dataset.id;
      const e = ($('#tab')._events || []).find((x) => String(x.id) === id);
      const { items } = await apiClient.get(`/api/admin/events/${id}/registrations`);
      const st = { REGISTERED: 'Đã đăng ký', ATTENDED: 'Đã tham dự', CANCELLED: 'Đã hủy' };
      $('#ev-regs').replaceChildren(el('section', { class: 'panel mt-m' }, el('h3', {}, `Người đăng ký: ${e?.title || ''}`),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--sm', 'data-action': 'ev-csv', 'data-id': id }, 'Xuất CSV')),
        admin.table(['Họ tên', 'Liên hệ', 'Số người', 'Nhắc lịch', 'Trạng thái'], items.map((r) => el('tr', {},
          el('td', {}, el('strong', {}, r.full_name || '–'), el('div', { class: 'tiny muted' }, admin.dt(r.created_at))),
          el('td', { class: 'small' }, r.phone ? el('a', { href: `tel:${r.phone}` }, r.phone) : '–', r.email ? el('div', { class: 'tiny muted' }, r.email) : null),
          el('td', {}, String(r.guests)),
          el('td', { class: 'small' }, r.reminded_at ? admin.dt(r.reminded_at) : el('span', { class: 'muted' }, 'chưa')),
          el('td', {}, el('select', { 'data-reg': r.id, class: 'ev-att', 'aria-label': 'Trạng thái tham dự' }, Object.entries(st).map(([k, l]) => el('option', { value: k, selected: k === r.status }, l)))))), 'Chưa có ai đăng ký')));
      $('#ev-regs').scrollIntoView({ behavior: 'smooth' });
    },
    async 'ev-csv'(b) {
      try { await admin.download(`/api/admin/events/${b.dataset.id}/registrations.csv`, 'su-kien.csv'); } catch (e) { toast(e.message, 'error'); }
    },
  });
  document.addEventListener('change', async (ev) => {
    const s = ev.target.closest?.('select.ev-att');
    if (!s) return;
    try { await apiClient.put(`/api/admin/events/registrations/${s.dataset.reg}`, { status: s.value }); toast('Đã cập nhật', 'ok'); } catch (e) { toast(e.message, 'error'); }
  });
})();
