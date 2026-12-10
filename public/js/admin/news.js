/**
 * Tab "Tin tức tuyển sinh" (NEWS_MANAGE – Phòng Tuyển sinh, Quản trị): soạn, đăng/ẩn, ghim, hẹn giờ đăng, ảnh bìa,
 * chèn ảnh vào nội dung; xem trước đúng như trang công khai (hht.richText).
 */
(function () {
  'use strict';
  const STATUS = { DRAFT: ['Nháp', 'badge--wait'], PUBLISHED: ['Đã đăng', 'badge--go'], HIDDEN: ['Đã ẩn', ''] };
  let data = { items: [], categories: {} };
  let cover = null;
  const localDt = (iso) => {
    if (!iso) return '';
    const d = new Date(iso); const z = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
  };

  function editor(p = null) {
    const d = p || { category: 'TUYEN_SINH', status: 'DRAFT', body: '', summary: '' };
    cover = d.coverMediaId ? { id: d.coverMediaId, url: d.coverUrl } : null;
    const preview = el('div', { class: 'news-preview prose', id: 'news-preview' });
    const coverBox = el('div', { id: 'news-cover' });
    const renderCover = () => coverBox.replaceChildren(cover ? el('div', { class: 'thumb-item' }, el('img', { src: cover.url, alt: '' }), el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'news-cover-remove' }, 'Bỏ ảnh')) : el('p', { class: 'hint' }, 'Chưa có ảnh bìa'),
      el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'news-cover' }, cover ? 'Đổi ảnh bìa' : 'Tải ảnh bìa'));
    coverBox.render = renderCover; renderCover();
    const body = el('textarea', { name: 'body', rows: '16', maxlength: '30000', id: 'news-body', placeholder: '## Tiêu đề mục\nĐoạn văn…\n- Gạch đầu dòng\n[Chữ liên kết](https://hht.edu.vn)' }, d.body || '');
    const tool = (label, insert, title) => el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'news-insert', 'data-insert': insert, title }, label);
    const form = el('form', { class: 'form panel mb-m', 'data-action': 'news-save', 'data-id': d.id || '' },
      el('h3', {}, p ? `Sửa tin: ${p.title}` : 'Viết tin mới'),
      el('div', { class: 'admin-split' },
        el('div', {},
          el('label', {}, 'Tiêu đề', el('input', { name: 'title', value: d.title || '', required: true, maxlength: '250' })),
          el('div', { class: 'admin-form-grid-3' },
            el('label', {}, 'Chuyên mục', el('select', { name: 'category' }, Object.entries(data.categories).map(([k, v]) => el('option', { value: k, selected: k === d.category }, v)))),
            el('label', {}, 'Trạng thái', el('select', { name: 'status' }, Object.entries(STATUS).map(([k, [v]]) => el('option', { value: k, selected: k === d.status }, v)))),
            el('label', {}, 'Ngày đăng (hẹn giờ)', el('input', { name: 'publishedAt', type: 'datetime-local', value: localDt(d.publishedAt) }), el('span', { class: 'hint' }, 'Trống = đăng ngay khi chọn "Đã đăng"'))),
          el('label', {}, 'Tóm tắt (hiện ở danh sách tin)', el('textarea', { name: 'summary', rows: '2', maxlength: '600' }, d.summary || '')),
          el('div', {}, el('span', { class: 'setting-name' }, 'Nội dung'),
            el('div', { class: 'btn-row mb-0' }, tool('Tiêu đề', '\n## ', 'Tiêu đề mục'), tool('Gạch đầu dòng', '\n- ', 'Danh sách'), tool('Chữ đậm', '**chữ đậm**', 'Chữ đậm'),
              tool('Liên kết', '[chữ hiển thị](https://hht.edu.vn)', 'Liên kết'),
              el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'news-insert-image' }, 'Chèn ảnh')),
            body),
          el('div', { class: 'admin-form-grid-3' },
            el('div', {}, el('span', { class: 'setting-name' }, 'Ảnh bìa'), coverBox),
            el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isPinned', checked: Boolean(d.isPinned) }), 'Ghim lên đầu trang tin'),
            p ? el('label', {}, 'Đường dẫn tin', el('input', { name: 'slug', value: d.slug, maxlength: '120' })) : null)),
        el('div', {}, el('span', { class: 'setting-name' }, 'Xem trước'), preview)),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu tin'),
        p && p.status === 'PUBLISHED' ? el('a', { class: 'btn', href: `/tin-tuc-chi-tiet.html?slug=${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Xem trên trang ↗') : null,
        el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'news-cancel' }, 'Hủy'),
        p ? el('button', { class: 'btn btn--danger btn--sm push-right', type: 'button', 'data-action': 'news-delete', 'data-id': p.id, 'data-title': p.title }, 'Xóa tin') : null));
    const update = () => preview.replaceChildren(
      cover ? el('img', { src: cover.url, alt: '', class: 'article-cover' }) : null,
      el('h2', {}, form.title.value || '(Chưa có tiêu đề)'), form.summary.value ? el('p', { class: 'lede' }, form.summary.value) : null, hht.richText(body.value));
    form.addEventListener('input', update);
    form.update = update;
    update();
    return form;
  }

  admin.register({
    id: 'news', title: 'Tin tức tuyển sinh', perm: 'NEWS_MANAGE', events: ['NEWS_UPDATED'],
    async render(root) {
      const st = root.dataset.newsStatus || '';
      data = await apiClient.get(`/api/admin/news${st ? `?status=${st}` : ''}`);
      root.replaceChildren(
        el('div', { class: 'toolbar' },
          ['', 'PUBLISHED', 'DRAFT', 'HIDDEN'].map((k) => el('button', { class: `btn btn--sm ${k === st ? 'btn--primary' : ''}`, 'data-action': 'news-filter', 'data-value': k }, k ? STATUS[k][0] : 'Tất cả')),
          el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'news-new' }, '+ Viết tin mới'),
          el('a', { class: 'btn btn--sm btn--ghost', href: '/tin-tuc.html', target: '_blank', rel: 'noopener' }, 'Xem trang Tin tức ↗')),
        el('p', { class: 'small muted' }, 'Tin "Đã đăng" hiện ở trang Tin tức, trang chủ (3 tin mới nhất) và trợ lý đọc được để trả lời thí sinh. Tin ghim luôn đứng đầu.'),
        el('div', { id: 'news-editor' }),
        admin.table(['', 'Tiêu đề', 'Chuyên mục', 'Trạng thái', 'Ngày đăng', 'Lượt xem', ''], data.items.map((n) => el('tr', {},
          el('td', {}, n.coverUrl ? el('img', { class: 'thumb', src: n.coverUrl, alt: '' }) : el('span', { class: 'thumb' })),
          el('td', {}, el('strong', {}, n.title), n.isPinned ? el('span', { class: 'badge badge--wait ml-s' }, 'Ghim') : null, el('div', { class: 'tiny muted' }, n.authorName ? `Người đăng: ${n.authorName}` : '')),
          el('td', { class: 'small' }, n.categoryLabel),
          el('td', {}, el('span', { class: `badge ${STATUS[n.status][1]}` }, STATUS[n.status][0]), n.status === 'PUBLISHED' && n.publishedAt && new Date(n.publishedAt) > new Date() ? el('div', { class: 'tiny muted' }, 'Hẹn giờ') : null),
          el('td', { class: 'small' }, admin.dt(n.publishedAt)),
          el('td', {}, String(n.views)),
          el('td', {}, el('div', { class: 'btn-row nowrap' },
            el('button', { class: 'btn btn--sm', 'data-action': 'news-edit', 'data-id': n.id }, 'Sửa'),
            el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'news-toggle', 'data-id': n.id, 'data-status': n.status === 'PUBLISHED' ? 'HIDDEN' : 'PUBLISHED' }, n.status === 'PUBLISHED' ? 'Ẩn' : 'Đăng'))))), 'Chưa có tin nào – bấm "Viết tin mới"'));
    },
  });

  const box = () => $('#news-editor');
  const show = (form) => { box().replaceChildren(form); form.scrollIntoView({ behavior: 'smooth', block: 'start' }); form.title.focus(); };
  function insertAt(text) {
    const t = $('#news-body');
    const s = t.selectionStart ?? t.value.length;
    t.value = t.value.slice(0, s) + text + t.value.slice(t.selectionEnd ?? s);
    t.focus(); t.selectionStart = t.selectionEnd = s + text.length;
    t.closest('form').update();
  }
  actionDelegate.register({
    'news-filter': (b) => { $('#tab').dataset.newsStatus = b.dataset.value; admin.reload(); },
    'news-new': () => show(editor()),
    'news-edit': (b) => show(editor(data.items.find((n) => String(n.id) === b.dataset.id))),
    'news-cancel': () => box().replaceChildren(),
    'news-insert': (b) => insertAt(b.dataset.insert),
    async 'news-insert-image'() {
      const [file] = await admin.pickFiles();
      if (!file) return;
      try { toast('Đang tải ảnh…'); const r = await admin.uploadImage(file, { purpose: 'NEWS' }); insertAt(`\n[[anh:${r.id}|Chú thích ảnh]]\n`); toast('Đã chèn ảnh – sửa chữ "Chú thích ảnh" nếu cần', 'ok'); } catch (e) { toast(e.message, 'error'); }
    },
    async 'news-cover'() {
      const [file] = await admin.pickFiles();
      if (!file) return;
      try { toast('Đang tải ảnh…'); const r = await admin.uploadImage(file, { purpose: 'NEWS' }); cover = { id: r.id, url: r.url }; $('#news-cover').render(); $('#news-editor form').update(); } catch (e) { toast(e.message, 'error'); }
    },
    'news-cover-remove'() { cover = null; $('#news-cover').render(); $('#news-editor form').update(); },
    async 'news-save'(f) {
      const fd = new FormData(f);
      const body = {
        title: fd.get('title'), summary: fd.get('summary') || '', body: fd.get('body') || '', category: fd.get('category'), status: fd.get('status'),
        isPinned: fd.get('isPinned') === 'on', coverMediaId: cover ? cover.id : null,
      };
      if (fd.get('publishedAt')) body.publishedAt = new Date(String(fd.get('publishedAt'))).toISOString();
      if (fd.get('slug')) body.slug = fd.get('slug');
      try {
        if (f.dataset.id) await apiClient.put(`/api/admin/news/${f.dataset.id}`, body);
        else await apiClient.post('/api/admin/news', body);
        toast(body.status === 'PUBLISHED' ? 'Đã lưu và đăng tin' : 'Đã lưu tin', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'news-toggle'(b) {
      try { await apiClient.put(`/api/admin/news/${b.dataset.id}`, { status: b.dataset.status }); toast(b.dataset.status === 'PUBLISHED' ? 'Đã đăng tin' : 'Đã ẩn tin', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'news-delete'(b) {
      if (!(await confirmDialog(`Xóa hẳn tin "${b.dataset.title}"? Muốn giữ lại thì chọn "Ẩn".`, { okText: 'Xóa tin', danger: true }))) return;
      try { await apiClient.del(`/api/admin/news/${b.dataset.id}`); toast('Đã xóa tin', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
