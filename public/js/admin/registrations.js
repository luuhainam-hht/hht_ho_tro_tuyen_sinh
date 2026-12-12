(function () {
  'use strict';
  /** Tab "Đăng ký xét tuyển": danh sách thí sinh đăng ký trực tuyến (họ tên, SĐT, email, địa chỉ, nguyện vọng). */
  const STATUS = { NEW: ['Mới gửi', 'badge--stop'], CONTACTED: ['Đã liên hệ', 'badge--wait'], CONFIRMED: ['Đã xác nhận', 'badge--go'], CANCELLED: ['Đã hủy', ''] };
  const SOURCE = { direct: 'Vào thẳng', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
  const wishText = (w) => `${w.majorName}${w.levelName ? ` – ${w.levelName}` : ''}`;

  async function refreshBadge() {
    if (!admin.can('REGISTRATION_MANAGE')) return;
    try { const r = await apiClient.get('/api/admin/registrations?status=NEW&size=10'); admin.setBadge('registrations', r.total); } catch { /* bỏ qua */ }
  }
  admin.onRefresh('registrations', (type) => { if (type.startsWith('REGISTRATION')) refreshBadge(); });
  setTimeout(refreshBadge, 1600);

  const query = (root, extra = {}) => new URLSearchParams(Object.entries({
    status: root.dataset.regStatus || '', q: root.dataset.regQ || '', majorCode: root.dataset.regMajor || '', page: root.dataset.regPage || '', ...extra,
  }).filter(([, v]) => v));

  admin.register({
    id: 'registrations', title: 'Đăng ký xét tuyển', perm: 'REGISTRATION_MANAGE', events: ['REGISTRATION_CREATED', 'REGISTRATION_UPDATED'],
    async render(root) {
      const [data, majors] = await Promise.all([apiClient.get(`/api/admin/registrations?${query(root)}`), apiClient.get('/api/handbook/majors')]);
      refreshBadge();
      const c = data.counts || {};
      const total = Object.values(c).reduce((s, n) => s + n, 0);
      const pages = Math.max(1, Math.ceil(data.total / data.size));
      root.replaceChildren(
        el('p', { class: 'small muted' }, 'Thí sinh đăng ký ở trang "Đăng ký xét tuyển trực tuyến" (chỉ họ tên, số điện thoại, email, địa chỉ và nguyện vọng – không có ảnh hay giấy tờ). Gọi xác nhận rồi cập nhật trạng thái; hồ sơ gốc nhận khi thí sinh đặt lịch tới Trường.'),
        el('div', { class: 'kpis' },
          el('div', { class: 'kpi' }, el('span', {}, 'Tổng đăng ký'), el('strong', {}, String(total))),
          Object.entries(STATUS).map(([k, [label]]) => el('div', { class: 'kpi' }, el('span', {}, label), el('strong', {}, String(c[k] || 0))))),
        el('form', { class: 'toolbar', 'data-action': 'reg-search' },
          ['', ...Object.keys(STATUS)].map((s) => el('button', { type: 'button', class: `btn btn--sm ${s === (root.dataset.regStatus || '') ? 'btn--primary' : ''}`, 'data-action': 'reg-filter', 'data-value': s }, s ? STATUS[s][0] : 'Tất cả')),
          el('label', {}, 'Ngành ', el('select', { name: 'major' }, el('option', { value: '' }, 'Tất cả'), majors.majors.map((m) => el('option', { value: m.code, selected: m.code === root.dataset.regMajor }, m.name)))),
          el('label', {}, 'Tìm ', el('input', { name: 'q', value: root.dataset.regQ || '', placeholder: 'Tên, SĐT, mã', maxlength: '100' })),
          el('button', { type: 'submit', class: 'btn btn--sm' }, 'Lọc'),
          el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'reg-export', 'data-format': 'xlsx' }, 'Xuất Excel'),
          el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'reg-export', 'data-format': 'csv' }, 'Xuất CSV')),
        admin.table(['Gửi lúc', 'Thí sinh', 'Nguyện vọng', 'Trạng thái', 'Cán bộ xử lý', ''], data.items.map((x) => el('tr', {},
          el('td', { class: 'small' }, admin.dt(x.created_at), el('div', { class: 'tiny muted' }, x.code),
            x.source ? el('div', { class: 'tiny muted', title: x.landing_page ? `Trang vào đầu tiên: ${x.landing_page}` : '' }, `Nguồn: ${SOURCE[x.source] || x.source}`) : null),
          el('td', {}, el('strong', {}, x.full_name),
            el('div', { class: 'small nowrap' }, el('a', { href: `tel:${x.phone}` }, x.phone), x.phone_verified ? el('span', { class: 'tiny muted', title: 'Đã xác thực OTP' }, ' ✓') : null, ' · ', el('a', { href: `https://zalo.me/${x.phone}`, target: '_blank', rel: 'noopener' }, 'Zalo')),
            x.email ? el('div', { class: 'tiny muted' }, x.email) : null,
            x.address ? el('div', { class: 'tiny muted' }, x.address) : null,
            admin.potential(x.academic_score)),
          el('td', { class: 'small' }, el('ol', { class: 'mb-0' }, x.wishes.map((w) => el('li', {}, wishText(w))))),
          el('td', {}, el('span', { class: `badge ${STATUS[x.status][1]}` }, STATUS[x.status][0])),
          el('td', { class: 'small' }, x.handled_by_name || el('span', { class: 'muted' }, '—'), x.staff_note ? el('div', { class: 'tiny muted' }, x.staff_note) : null),
          el('td', {}, el('button', { class: 'btn btn--sm', 'data-action': 'reg-open', 'data-id': x.id }, 'Cập nhật')))), 'Chưa có đăng ký nào'),
        pages > 1 ? el('div', { class: 'btn-row mt-s' },
          el('button', { class: 'btn btn--sm', 'data-action': 'reg-page', 'data-value': String(data.page - 1), disabled: data.page <= 1 }, '‹ Trước'),
          el('span', { class: 'small' }, `Trang ${data.page}/${pages} · ${data.total} đăng ký`),
          el('button', { class: 'btn btn--sm', 'data-action': 'reg-page', 'data-value': String(data.page + 1), disabled: data.page >= pages }, 'Sau ›')) : null,
        el('div', { id: 'reg-detail' }));
      root._regItems = data.items;
    },
  });

  const STATUS_NAME = (k) => (k ? (STATUS[k] || [k])[0] : '');
  async function loadHistory(id, box) {
    try {
      const { items } = await apiClient.get(`/api/admin/registrations/${id}/history`);
      box.replaceChildren(el('h4', { class: 'mb-0' }, 'Lịch sử xử lý'), el('ol', { class: 'small' }, items.map((h) => el('li', {},
        `${admin.dt(h.created_at)} – `, h.from_status && h.from_status !== h.to_status ? `${STATUS_NAME(h.from_status)} → ${STATUS_NAME(h.to_status)}` : STATUS_NAME(h.to_status),
        h.actor_name ? ` · ${h.actor_name}` : ' · thí sinh', h.note ? el('span', { class: 'muted' }, ` · ${h.note}`) : null))));
    } catch (e) { box.replaceChildren(el('p', { class: 'small muted' }, e.message)); }
  }
  function openDetail(id) {
    const x = ($('#tab')._regItems || []).find((r) => String(r.id) === String(id));
    if (!x) return;
    const box = $('#reg-detail');
    box.replaceChildren(el('form', { class: 'panel form mt-m', 'data-action': 'reg-save', 'data-id': x.id },
      el('h3', {}, `${x.full_name} · ${x.code}`),
      el('p', { class: 'small mb-0' }, `${x.phone}${x.email ? ` · ${x.email}` : ''}${x.address ? ` · ${x.address}` : ''} `, admin.potential(x.academic_score)),
      el('p', { class: 'small' }, 'Nguyện vọng: ', x.wishes.map((w, i) => `${i + 1}. ${wishText(w)}`).join('   ')),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Trạng thái', el('select', { name: 'status' }, Object.entries(STATUS).map(([k, [label]]) => el('option', { value: k, selected: k === x.status }, label)))),
        el('label', {}, 'Ghi chú (chỉ cán bộ xem)', el('textarea', { name: 'note', rows: '2', maxlength: '1000' }, x.staff_note || ''))),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--sm btn--primary' }, 'Lưu'),
        el('a', { class: 'btn btn--sm', href: `tel:${x.phone}` }, 'Gọi'), el('a', { class: 'btn btn--sm', href: `https://zalo.me/${x.phone}`, target: '_blank', rel: 'noopener' }, 'Nhắn Zalo'))));
    const hist = el('div', { class: 'mt-s' }, el('p', { class: 'small muted' }, 'Đang tải lịch sử…'));
    box.firstChild.append(hist);
    loadHistory(x.id, hist);
    box.scrollIntoView({ behavior: 'smooth' });
  }

  async function download(path, name) {
    const res = await apiClient.raw('GET', path);
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const a = el('a', { href: URL.createObjectURL(blob), download: (/filename="([^"]+)"/.exec(cd) || [])[1] || name });
    document.body.append(a); a.click(); a.remove();
  }

  actionDelegate.register({
    'reg-filter': (b) => { const t = $('#tab'); t.dataset.regStatus = b.dataset.value; t.dataset.regPage = ''; admin.reload(); },
    'reg-search': (f) => { const t = $('#tab'); t.dataset.regQ = f.q.value.trim(); t.dataset.regMajor = f.major.value; t.dataset.regPage = ''; admin.reload(); },
    'reg-page': (b) => { $('#tab').dataset.regPage = b.dataset.value; admin.reload(); },
    'reg-open': (b) => openDetail(b.dataset.id),
    async 'reg-save'(f) {
      try { await apiClient.put(`/api/admin/registrations/${f.dataset.id}`, { status: f.status.value, note: f.note.value }); toast('Đã cập nhật', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'reg-export'(b) {
      b.disabled = true;
      try { await download(`/api/admin/registrations/export?${query($('#tab'), { format: b.dataset.format, page: '' })}`, `dang-ky-xet-tuyen.${b.dataset.format}`); toast('Đã xuất file', 'ok'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
  });
})();
