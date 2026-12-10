/**
 * Tab "Nội dung trang web" (SITE_CONTENT – Phòng Tuyển sinh, Quản trị): sửa mọi dòng chữ trên các trang công khai
 * (menu, tiêu đề, lời giới thiệu, nút, thẻ lối tắt…). Ô trống = dùng chữ mặc định. Trang "Giới thiệu" (nhóm thực hiện) cố định.
 * Dữ liệu ngành, hồ sơ, lịch, liên hệ, cán bộ, tin tức, khảo sát… sửa ở các tab riêng (liệt kê ở đầu tab).
 */
(function () {
  'use strict';
  let data = null;
  const LINKS = [
    ['majors', 'Ngành học (giới thiệu, ảnh, học phí, chương trình)'], ['admission-info', 'Hồ sơ, lịch, hướng dẫn, liên hệ, hệ tuyển sinh'],
    ['contact-cards', 'Đội ngũ tư vấn (ảnh, số điện thoại)'], ['consult', 'Phân công tư vấn'], ['news', 'Tin tức tuyển sinh'],
    ['survey', 'Câu hỏi khảo sát gợi ý ngành'], ['roadmap', 'Sơ đồ lộ trình học tập'], ['fees', 'Kinh phí nhập học'], ['faq', 'Hỏi đáp (FAQ)'],
  ];

  function field(i) {
    const id = `cms-${i.key.replace(/[^a-z0-9]/g, '-')}`;
    const multi = i.type !== 'text';
    const control = multi
      ? el('textarea', { id, 'data-cms-key': i.key, 'data-initial': i.value, rows: i.type === 'cards' ? '5' : i.type === 'lines' ? '4' : '3', maxlength: '3000', placeholder: i.defaultValue }, i.value)
      : el('input', { id, 'data-cms-key': i.key, 'data-initial': i.value, value: i.value, maxlength: '300', placeholder: i.defaultValue });
    const hint = i.type === 'lines' ? 'Mỗi dòng một mục.' : i.type === 'cards' ? 'Mỗi dòng: Tiêu đề | Mô tả | Đường dẫn (vd /ho-so.html).' : '';
    return el('div', { class: `cms-row${i.customized ? ' is-custom' : ''}` },
      el('div', {}, el('label', { for: id, class: 'setting-name' }, i.label), el('p', { class: 'hint' }, `${hint} Để trống = dùng chữ mặc định.`.trim())),
      el('div', {}, control, i.customized ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'cms-reset', 'data-key': i.key }, 'Dùng chữ mặc định') : null));
  }

  const SRC = { FAQ: 'Hỏi đáp đã duyệt', CHAT: 'Thí sinh tự gõ', PINNED: 'Nhập tay' };
  const MODE = { AUTO: 'Tự động: câu hỏi nhiều nhất (bù bằng câu nhập tay khi chưa đủ)', MIXED: 'Câu nhập tay đứng trước, rồi tới câu hỏi nhiều', MANUAL: 'Chỉ câu nhập tay' };
  /** Khung "Câu hỏi nhanh" ở trang chủ: lấy theo câu thí sinh hỏi nhiều – xem xếp hạng, ẩn câu không phù hợp. */
  async function popularPanel() {
    const p = await apiClient.get('/api/admin/popular-questions');
    return el('section', { class: 'panel settings mt-m', id: 'popular-panel' },
      el('h3', { class: 'mb-0' }, 'Câu hỏi nhanh dưới ô hỏi (tự cập nhật theo câu thí sinh hỏi nhiều)'),
      el('p', { class: 'small muted' }, `Đếm số người hỏi trong ${p.days} ngày gần nhất. Câu trả lời khớp Hỏi đáp đã duyệt hiện đúng câu hỏi chuẩn; câu thí sinh tự gõ chỉ hiện khi ít nhất ${p.minSessions} người khác nhau hỏi, đã được trợ lý trả lời và không chứa thông tin cá nhân. Câu nào không muốn hiện thì bấm "Ẩn".`),
      el('form', { class: 'form', 'data-action': 'popular-save' },
        el('div', { class: 'admin-form-grid-3' },
          el('label', {}, 'Cách chọn câu hỏi', el('select', { name: 'mode' }, Object.entries(MODE).map(([k, v]) => el('option', { value: k, selected: k === p.mode }, v)))),
          el('label', {}, 'Số câu hiện', el('input', { name: 'count', type: 'number', min: '1', max: '10', value: p.count })),
          el('label', {}, 'Tính trong (ngày)', el('input', { name: 'days', type: 'number', min: '1', max: '365', value: p.days }))),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lưu cách chọn'))),
      el('p', { class: 'small mt-s' }, el('strong', {}, 'Đang hiện trên trang chủ: '), p.preview.length ? p.preview.map((x) => x.question).join(' · ') : 'chưa có'),
      p.items.length ? admin.table(['Câu hỏi', 'Số người hỏi', 'Nguồn', ''], p.items.slice(0, 20).map((x) => el('tr', { class: x.hidden ? 'muted' : '' },
        el('td', {}, x.question), el('td', {}, String(x.sessions)), el('td', { class: 'small' }, SRC[x.source] || x.source),
        el('td', {}, el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'popular-toggle', 'data-q': x.question, 'data-hidden': String(x.hidden) }, x.hidden ? 'Hiện lại' : 'Ẩn')))))
        : el('p', { class: 'note small' }, 'Chưa đủ dữ liệu câu hỏi – trang chủ đang dùng câu nhập tay ở ô "Câu hỏi nhanh nhập tay" bên trên.'),
      p.hiddenList.length ? el('p', { class: 'small muted' }, `Đang ẩn ${p.hiddenList.length} câu.`, ' ', el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'popular-unhide-all' }, 'Hiện lại tất cả')) : null);
  }
  let popularHidden = [];

  admin.register({
    id: 'site-content', title: 'Nội dung trang web', perm: 'SITE_CONTENT', events: [],
    async render(root) {
      data = await apiClient.get('/api/admin/site-content');
      const page = root.dataset.cmsPage || Object.keys(data.pages)[0];
      const count = (p) => data.items.filter((i) => i.page === p && i.customized).length;
      root.replaceChildren(
        el('p', { class: 'small' }, 'Sửa chữ hiển thị trên trang tuyển sinh. Lưu xong, thí sinh thấy ngay (không cần khởi động lại). Trang "Giới thiệu" (sản phẩm và nhóm thực hiện) cố định, không sửa ở đây.'),
        el('p', { class: 'small muted' }, 'Dữ liệu khác sửa ở: ', LINKS.filter(([id]) => $(`#admin-nav [data-tab="${id}"]`)).map(([id, label], k) => [k ? ' · ' : '', el('a', { href: '#', 'data-action': 'tab', 'data-tab': id }, label)])),
        el('div', { class: 'subtabs', role: 'tablist' }, Object.entries(data.pages).map(([k, label]) => el('button', {
          class: `btn btn--sm ${k === page ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(k === page), 'data-action': 'cms-page', 'data-value': k,
        }, label, count(k) ? ` (${count(k)})` : ''))),
        el('form', { class: 'panel settings mt-m', 'data-action': 'cms-save' },
          data.items.filter((i) => i.page === page).map(field),
          el('div', { class: 'btn-row mt-m' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu thay đổi'),
            el('a', { class: 'btn btn--ghost', href: page === 'home' ? '/' : page === 'layout' ? '/' : `/${page === 'nganh' ? 'nganh' : page}.html`, target: '_blank', rel: 'noopener' }, 'Xem trang ↗'))));
      if (page === 'home') {
        try {
          const panel = await popularPanel();
          popularHidden = (await apiClient.get('/api/admin/popular-questions')).hiddenList;
          root.querySelector('form[data-action="cms-save"]').after(panel);
        } catch (e) { root.append(el('p', { class: 'note small' }, e.message)); }
      }
    },
  });

  actionDelegate.register({
    async 'popular-save'(f) {
      try { await apiClient.put('/api/admin/popular-questions', { mode: f.mode.value, count: Number(f.count.value), days: Number(f.days.value) }); toast('Đã lưu', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'popular-toggle'(b) {
      const q = b.dataset.q;
      const hidden = b.dataset.hidden === 'true' ? popularHidden.filter((x) => x.trim().toLowerCase() !== q.trim().toLowerCase()) : [...popularHidden, q];
      try { await apiClient.put('/api/admin/popular-questions', { hidden }); toast(b.dataset.hidden === 'true' ? 'Đã hiện lại câu hỏi' : 'Đã ẩn câu hỏi', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'popular-unhide-all'() {
      try { await apiClient.put('/api/admin/popular-questions', { hidden: [] }); toast('Đã hiện lại tất cả', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    'cms-page': (b) => { $('#tab').dataset.cmsPage = b.dataset.value; admin.reload(); },
    async 'cms-save'(form) {
      const changed = $$('[data-cms-key]', form).filter((x) => x.value.trim() !== (x.dataset.initial || '').trim());
      if (!changed.length) { toast('Chưa có thay đổi nào', 'info'); return; }
      try {
        await apiClient.put('/api/admin/site-content', { entries: Object.fromEntries(changed.map((x) => [x.dataset.cmsKey, x.value])) });
        try { localStorage.removeItem('hht.content.v1'); } catch { /* */ }
        toast(`Đã lưu ${changed.length} mục`, 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'cms-reset'(b) {
      try { await apiClient.put('/api/admin/site-content', { entries: { [b.dataset.key]: '' } }); toast('Đã trở về chữ mặc định', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
