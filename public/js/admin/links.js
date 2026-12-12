/**
 * Tab "Mã QR theo kênh": mỗi tờ rơi / băng rôn / bài Facebook / nhóm Zalo một mã QR riêng (đường dẫn ngắn /q/<mã>).
 * Đếm lượt quét và số thí sinh mỗi kênh mang lại (đăng ký xét tuyển, đặt lịch, hỏi cán bộ, đăng ký sự kiện).
 */
(function () {
  'use strict';

  const PAGES = [
    ['/', 'Trang chủ'], ['/dang-ky-xet-tuyen.html', 'Đăng ký xét tuyển'], ['/nganh.html', 'Ngành học'], ['/su-kien.html', 'Sự kiện / Ngày hội'],
    ['/dat-lich.html', 'Đặt lịch nộp hồ sơ'], ['/goi-y-nganh.html', 'Gợi ý ngành (khảo sát)'], ['/lo-trinh.html', 'Lộ trình học tập'],
    ['/ho-so.html', 'Hồ sơ cần nộp'], ['/tin-tuc.html', 'Tin tức tuyển sinh'], ['/lien-he.html', 'Liên hệ tư vấn'],
  ];
  const fmt = (n) => Number(n || 0).toLocaleString('vi-VN');
  let channels = {};
  const shortUrl = (code) => `${location.origin}/q/${code}`;

  function qrThumb(code, size = 64) {
    try { return hhtQr.svg(shortUrl(code), { size, margin: 2, label: `Mã QR ${code}` }); } catch { return el('span', { class: 'tiny muted' }, 'QR'); }
  }

  function form(x = {}) {
    const known = PAGES.some(([p]) => p === (x.target_path || '/'));
    return el('form', { class: 'panel form mt-m', 'data-action': 'qr-save', 'data-id': x.id || '' },
      el('h3', {}, x.id ? `Sửa: ${x.name}` : 'Tạo mã QR cho một kênh'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Tên kênh *', el('input', { name: 'name', required: true, maxlength: '120', value: x.name || '', placeholder: 'VD: Tờ rơi THCS Tây Mỗ – tháng 1' })),
        el('label', {}, 'Loại kênh', el('select', { name: 'channel' }, Object.entries(channels).map(([k, l]) => el('option', { value: k, selected: k === (x.channel || 'FLYER') }, l)))),
        el('label', {}, 'Quét xong mở trang', el('select', { name: 'page' },
          PAGES.map(([p, l]) => el('option', { value: p, selected: p === (x.target_path || '/') }, l)),
          el('option', { value: '__custom', selected: !known }, 'Trang khác (gõ đường dẫn)…'))),
        el('label', { class: known ? 'hidden' : '', id: 'qr-custom' }, 'Đường dẫn trang', el('input', { name: 'custom', maxlength: '200', value: known ? '' : x.target_path || '', placeholder: '/nganh-chi-tiet.html?code=6480202' })),
        x.id ? el('label', {}, 'Mã đường dẫn', el('input', { value: x.code, disabled: true, title: 'Mã đã in trên QR nên không đổi được' }))
          : el('label', {}, el('span', {}, 'Mã đường dẫn ', el('span', { class: 'hint' }, '(để trống = tự tạo từ tên)')), el('input', { name: 'code', maxlength: '36', placeholder: 'to-roi-thcs-tay-mo', pattern: '[a-z0-9][a-z0-9-]{1,35}' })),
        el('label', {}, 'Ghi chú', el('input', { name: 'note', maxlength: '500', value: x.note || '', placeholder: 'In 500 tờ, phát ngày 15/01' }))),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, 'Lưu'),
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'qr-cancel' }, 'Đóng')),
      el('p', { class: 'tiny muted' }, 'Thí sinh quét mã sẽ mở trang đã chọn. Mọi đăng ký, đặt lịch, câu hỏi gửi cán bộ, đăng ký sự kiện của người đó trong 30 ngày được tính cho kênh này.'));
  }

  function sparkline(items) {
    const max = Math.max(1, ...items.map((d) => d.scans));
    return el('div', { class: 'qr-spark', 'aria-label': 'Lượt quét 30 ngày' }, items.map((d) => {
      const b = el('span', { title: `${d.day.split('-').reverse().join('/')}: ${d.scans} lượt` });
      b.style.height = `${Math.max(2, (d.scans / max) * 100)}%`;
      return b;
    }));
  }

  admin.register({
    id: 'qr-links', title: 'Mã QR theo kênh', perm: 'EVENT_MANAGE', events: ['QR_LINKS_UPDATED', 'REGISTRATION_CREATED', 'APPOINTMENT_BOOKED', 'EVENT_REGISTERED'],
    async render(root) {
      const data = await apiClient.get('/api/admin/qr-links');
      channels = data.channels;
      root._links = data.items;
      const tot = data.items.reduce((a, x) => ({ scans: a.scans + x.scans, actions: a.actions + x.actions }), { scans: 0, actions: 0 });
      root.replaceChildren(
        el('p', { class: 'small muted' }, 'In mã QR riêng lên từng tờ rơi, băng rôn, bài đăng Facebook/Zalo/TikTok để biết kênh nào mang lại nhiều thí sinh nhất. Kết quả tổng hợp cũng hiện ở Báo cáo lãnh đạo › "Thí sinh đến từ đâu".'),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary btn--sm', 'data-action': 'qr-new' }, '+ Tạo mã QR'),
          data.items.length ? el('span', { class: 'small muted' }, `${data.items.length} mã · ${fmt(tot.scans)} lượt quét · ${fmt(tot.actions)} thí sinh để lại thông tin`) : null),
        el('div', { id: 'qr-form' }),
        admin.table(['QR', 'Kênh', 'Lượt quét', 'Thí sinh để lại thông tin', 'Tỉ lệ', ''], data.items.map((x) => el('tr', { class: x.is_active ? '' : 'row-muted' },
          el('td', {}, qrThumb(x.code)),
          el('td', {}, el('strong', {}, x.name), x.is_active ? null : el('span', { class: 'badge badge--warn' }, ' Đã tắt'),
            el('div', { class: 'tiny muted' }, `${channels[x.channel] || x.channel} · mở ${x.target_path}`),
            el('div', { class: 'tiny' }, el('a', { href: shortUrl(x.code), target: '_blank', rel: 'noopener' }, shortUrl(x.code).replace(/^https?:\/\//, ''))),
            x.note ? el('div', { class: 'tiny muted' }, x.note) : null),
          el('td', {}, el('strong', {}, fmt(x.scans)), el('div', { class: 'tiny muted' }, `${fmt(x.scans7d)} trong 7 ngày`), x.last_scan_at ? el('div', { class: 'tiny muted' }, `gần nhất ${admin.dt(x.last_scan_at)}`) : null),
          el('td', { class: 'small' }, el('strong', {}, fmt(x.actions)),
            x.actions ? el('div', { class: 'tiny muted' }, [x.registrations && `${x.registrations} đăng ký xét tuyển`, x.appointments && `${x.appointments} đặt lịch`, x.consults && `${x.consults} hỏi cán bộ`, x.events && `${x.events} đăng ký sự kiện`].filter(Boolean).join(' · ')) : null),
          el('td', { class: 'small' }, x.conversion === null ? '–' : `${x.conversion}%`),
          el('td', {}, el('div', { class: 'btn-row' },
            el('button', { class: 'btn btn--sm btn--primary', 'data-action': 'qr-png', 'data-id': x.id }, 'Tải QR'),
            el('button', { class: 'btn btn--sm', 'data-action': 'qr-copy', 'data-code': x.code }, 'Chép link'),
            el('button', { class: 'btn btn--sm', 'data-action': 'qr-chart', 'data-id': x.id }, '30 ngày'),
            el('button', { class: 'btn btn--sm', 'data-action': 'qr-edit', 'data-id': x.id }, 'Sửa'),
            el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'qr-toggle', 'data-id': x.id }, x.is_active ? 'Tắt' : 'Bật'),
            x.scans ? null : el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'qr-del', 'data-id': x.id }, 'Xóa')),
          el('div', { id: `qr-chart-${x.id}` })))), 'Chưa có mã QR nào. Bấm "+ Tạo mã QR" để tạo mã cho tờ rơi hoặc bài đăng đầu tiên.'));
    },
  });

  const find = (id) => ($('#tab')._links || []).find((x) => String(x.id) === String(id));
  const bodyOf = (x, over = {}) => ({ name: x.name, channel: x.channel, targetPath: x.target_path, note: x.note, isActive: x.is_active, ...over });

  actionDelegate.register({
    'qr-new'() { $('#qr-form').replaceChildren(form()); $('#qr-form input[name="name"]').focus(); },
    'qr-cancel'() { $('#qr-form').replaceChildren(); },
    'qr-edit'(b) { const x = find(b.dataset.id); if (x) { $('#qr-form').replaceChildren(form(x)); $('#qr-form').scrollIntoView({ behavior: 'smooth' }); } },
    async 'qr-save'(f) {
      const targetPath = f.page.value === '__custom' ? f.custom.value.trim() : f.page.value;
      const body = { name: f.name.value.trim(), channel: f.channel.value, targetPath, note: f.note.value.trim(), isActive: true };
      if (!f.dataset.id && f.code?.value.trim()) body.code = f.code.value.trim().toLowerCase();
      try {
        if (f.dataset.id) await apiClient.put(`/api/admin/qr-links/${f.dataset.id}`, { ...body, isActive: find(f.dataset.id)?.is_active !== false });
        else await apiClient.post('/api/admin/qr-links', body);
        admin.markClean?.(); toast('Đã lưu mã QR', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'qr-toggle'(b) {
      const x = find(b.dataset.id);
      if (x.is_active && !(await confirmDialog(`Tắt mã "${x.name}"? Người quét mã đã in sẽ được đưa về trang chủ và không được tính lượt.`, { okText: 'Tắt mã' }))) return;
      try { await apiClient.put(`/api/admin/qr-links/${x.id}`, bodyOf(x, { isActive: !x.is_active })); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'qr-del'(b) {
      if (!(await confirmDialog('Xóa mã QR này?', { okText: 'Xóa', danger: true }))) return;
      try { await apiClient.del(`/api/admin/qr-links/${b.dataset.id}`); toast('Đã xóa', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'qr-copy'(b) {
      try { await navigator.clipboard.writeText(shortUrl(b.dataset.code)); toast('Đã chép đường dẫn – dán vào bài đăng Facebook/Zalo', 'ok'); } catch { toast(shortUrl(b.dataset.code), 'ok'); }
    },
    'qr-png'(b) {
      const x = find(b.dataset.id);
      const a = el('a', { href: hhtQr.pngDataUrl(shortUrl(x.code), { scale: 16, lines: ['Quét để tìm hiểu tuyển sinh', 'Trường CĐ Công nghệ cao Hà Nội', shortUrl(x.code).replace(/^https?:\/\//, '')] }), download: `qr-${x.code}.png` });
      document.body.append(a); a.click(); a.remove();
    },
    async 'qr-chart'(b) {
      const host = $(`#qr-chart-${b.dataset.id}`);
      if (host.children.length) { host.replaceChildren(); return; }
      try {
        const { items } = await apiClient.get(`/api/admin/qr-links/${b.dataset.id}/daily`);
        host.replaceChildren(sparkline(items), el('p', { class: 'tiny muted mb-0' }, `30 ngày gần nhất · ${fmt(items.reduce((s, d) => s + d.scans, 0))} lượt quét`));
      } catch (e) { toast(e.message, 'error'); }
    },
  });
  document.addEventListener('change', (ev) => {
    const s = ev.target.closest?.('form[data-action="qr-save"] select[name="page"]');
    if (s) $('#qr-custom').classList.toggle('hidden', s.value !== '__custom');
  });
})();
