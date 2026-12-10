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
    ['survey', 'Câu hỏi khảo sát gợi ý ngành'], ['fees', 'Kinh phí nhập học'], ['faq', 'Hỏi đáp (FAQ)'],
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
    },
  });

  actionDelegate.register({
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
