/**
 * Tab "Khoa đào tạo": hồ sơ từng khoa – thông tin chung, ban chủ nhiệm + giảng viên (ảnh chân dung), vị trí chức năng,
 * định hướng phát triển, thành tích, ảnh bìa + thư viện ảnh. "Điền nhanh bằng AI": dán đoạn giới thiệu khoa trên website trường.
 * Cán bộ Khoa chỉ thấy/sửa khoa của mình.
 */
(function () {
  'use strict';

  let list = [];
  let cur = null; // bản đang sửa (bản sao)
  const GROUPS = { LEADER: 'Ban chủ nhiệm khoa', TEACHER: 'Giảng viên' };

  function keepForm() {
    const f = $('#fac-form');
    if (!f || !cur) return;
    for (const k of ['founded', 'location', 'phone', 'email', 'websiteUrl', 'intro']) cur[k] = f[k].value;
    cur.orientations = f.orientations.value.split('\n').map((x) => x.trim()).filter(Boolean);
    cur.achievements = f.achievements.value.split('\n').map((x) => x.trim()).filter(Boolean);
    $$('[data-person]', f).forEach((row) => {
      const p = cur.people[Number(row.dataset.person)];
      p.group = row.querySelector('[name=pgroup]').value; p.title = row.querySelector('[name=ptitle]').value; p.name = row.querySelector('[name=pname]').value;
    });
    $$('[data-gcap]', f).forEach((i) => { cur.gallery[Number(i.dataset.gcap)].caption = i.value; });
  }

  function personRow(p, i) {
    return el('div', { class: 'fac-prow', 'data-person': String(i) },
      p.photoUrl ? el('img', { src: p.photoUrl, alt: '', class: 'fac-prow__img' }) : el('span', { class: 'fac-prow__img fac-person__ph' }, '?'),
      el('select', { name: 'pgroup', 'aria-label': 'Nhóm' }, Object.entries(GROUPS).map(([k, l]) => el('option', { value: k, selected: k === p.group }, l))),
      el('input', { name: 'ptitle', value: p.title || '', placeholder: 'Chức vụ (vd Trưởng khoa)', maxlength: '80', 'aria-label': 'Chức vụ' }),
      el('input', { name: 'pname', value: p.name || '', placeholder: 'Họ tên, học vị (vd TS. Nguyễn Văn A)', maxlength: '100', 'aria-label': 'Họ tên' }),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'fac-photo', 'data-index': String(i) }, p.photoUrl ? 'Đổi ảnh' : 'Tải ảnh'),
        p.photoUrl ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-photo-del', 'data-index': String(i) }, 'Bỏ ảnh') : null,
        i > 0 ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-up', 'data-index': String(i), title: 'Lên trên' }, '↑') : null,
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-pdel', 'data-index': String(i), 'aria-label': 'Xóa người này' }, '×')));
  }

  function form() {
    const f = cur;
    return el('form', { class: 'panel form', id: 'fac-form', 'data-action': 'fac-save' },
      el('div', { class: 'btn-row', style: null }, el('h2', { class: 'mb-0' }, `Khoa ${f.name}`), el('span', { class: 'badge' }, `${f.completeness}% đầy đủ`),
        el('a', { class: 'btn btn--sm', href: `/khoa.html?ten=${encodeURIComponent(f.name)}`, target: '_blank', rel: 'noopener' }, 'Xem trang khoa')),
      el('div', { class: 'ai-fill mt-s' }, el('strong', {}, '✨ Điền nhanh bằng AI: '),
        'dán nội dung trang giới thiệu khoa trên website trường (thành lập, địa điểm, trưởng/phó khoa, chức năng, định hướng…). AI tách vào các ô bên dưới để bạn xem lại rồi bấm Lưu.',
        el('textarea', { id: 'fac-ai-text', rows: '3', placeholder: 'Dán nội dung ở đây…', maxlength: '20000' }),
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'fac-ai' }, 'AI điền vào form')),
      el('div', { class: 'form-grid mt-m' },
        el('label', {}, 'Ngày thành lập', el('input', { name: 'founded', value: f.founded, maxlength: '60', placeholder: 'vd 25/06/2009' })),
        el('label', {}, 'Điện thoại', el('input', { name: 'phone', value: f.phone, maxlength: '40' })),
        el('label', {}, 'Email', el('input', { name: 'email', type: 'email', value: f.email, maxlength: '120' })),
        el('label', {}, 'Trang khoa trên website trường', el('input', { name: 'websiteUrl', value: f.websiteUrl, maxlength: '300', placeholder: 'vd https://hht.edu.vn/khoa-hoc/…' }))),
      el('label', {}, 'Địa điểm', el('input', { name: 'location', value: f.location, maxlength: '300' })),
      el('h3', { class: 'mt-m' }, 'Ban chủ nhiệm khoa & giảng viên'),
      el('p', { class: 'tiny muted' }, 'Ảnh chân dung JPG/PNG/WebP, nên chụp nửa người, nền sáng. Thứ tự trên trang theo thứ tự ở đây.'),
      el('div', { class: 'fac-plist' }, f.people.map(personRow)),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-padd', 'data-group': 'LEADER' }, '+ Thêm người ban chủ nhiệm'),
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-padd', 'data-group': 'TEACHER' }, '+ Thêm giảng viên')),
      el('label', { class: 'mt-m' }, 'Vị trí, chức năng', el('textarea', { name: 'intro', rows: '4', maxlength: '4000' }, f.intro)),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Định hướng phát triển (mỗi dòng một ý)', el('textarea', { name: 'orientations', rows: '6' }, f.orientations.join('\n'))),
        el('label', {}, 'Thành tích nổi bật (mỗi dòng một ý, không bắt buộc)', el('textarea', { name: 'achievements', rows: '6' }, f.achievements.join('\n')))),
      el('h3', { class: 'mt-m' }, 'Ảnh bìa & thư viện ảnh của khoa'),
      el('div', { class: 'thumb-row' },
        f.coverUrl ? el('div', { class: 'thumb-item' }, el('img', { src: f.coverUrl, alt: '' }), el('small', {}, '★ Ảnh bìa'), el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-cover-del' }, 'Bỏ ảnh bìa')) : null,
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'fac-cover' }, f.coverUrl ? 'Đổi ảnh bìa' : 'Tải ảnh bìa')),
      el('div', { class: 'thumb-row mt-s' }, f.gallery.map((g, i) => el('div', { class: 'thumb-item' }, el('img', { src: g.url, alt: '' }),
        el('input', { value: g.caption || '', placeholder: 'Chú thích', maxlength: '200', 'data-gcap': String(i), 'aria-label': 'Chú thích ảnh' }),
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'fac-gdel', 'data-index': String(i) }, 'Xóa')))),
      el('button', { type: 'button', class: 'btn btn--sm mt-s', 'data-action': 'fac-gadd' }, `+ Thêm ảnh (${f.gallery.length}/24)`),
      el('p', { class: 'tiny muted' }, 'Các nghề đào tạo của khoa tự lấy từ tab Ngành học. Mọi lần lưu đều giữ bản cũ ở tab Sao lưu & lịch sử.'),
      el('div', { class: 'btn-row mt-m' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Lưu')));
  }
  const redraw = () => { keepForm(); $('#fac-edit').replaceChildren(form()); $('#fac-form').dataset.dirty = '1'; };

  admin.register({
    id: 'faculties', title: 'Khoa đào tạo', perm: 'MAJOR_MANAGE', events: ['FACULTY_UPDATED'],
    async render(root) {
      list = (await apiClient.get('/api/admin/faculties')).items;
      const pick = root.dataset.fac && list.some((x) => x.name === root.dataset.fac) ? root.dataset.fac : list[0]?.name;
      cur = pick ? structuredClone(list.find((x) => x.name === pick)) : null;
      root.replaceChildren(el('p', { class: 'small muted' }, 'Giới thiệu khoa hiện ở tab "Về khoa" trên trang mỗi ngành và trang Khoa. Khoa chưa có nội dung thì trang ngành không hiện tab này.'),
        el('div', { class: 'fac-admin' },
          el('div', { class: 'fac-list' }, list.map((x) => el('button', { type: 'button', class: `fac-li${x.name === pick ? ' is-on' : ''}`, 'data-action': 'fac-pick', 'data-name': x.name },
            el('span', {}, x.name, el('small', {}, `${x.majorCount} ngành`)), el('span', { class: `badge ${x.completeness >= 70 ? 'badge--go' : x.completeness >= 30 ? 'badge--warn' : ''}` }, `${x.completeness}%`)))),
          el('div', { id: 'fac-edit' }, cur ? form() : el('p', {}, 'Chưa có khoa nào.'))));
    },
  });

  async function uploadOne() {
    const [file] = await admin.pickFiles();
    if (!file) return null;
    toast('Đang tải ảnh…');
    return admin.uploadImage(file, { purpose: 'MAJOR' });
  }

  actionDelegate.register({
    async 'fac-pick'(b) {
      if ($('#fac-form')?.dataset.dirty === '1' && !(await confirmDialog('Khoa đang sửa còn thay đổi chưa lưu. Bỏ thay đổi và chuyển khoa?', { okText: 'Chuyển', danger: true }))) return;
      $('#tab').dataset.fac = b.dataset.name; admin.reload();
    },
    'fac-padd'(b) { keepForm(); cur.people.push({ group: b.dataset.group, title: b.dataset.group === 'LEADER' ? '' : 'Giảng viên', name: '' }); redraw(); $$('#fac-form [name=pname]').at(-1)?.focus(); },
    'fac-pdel'(b) { keepForm(); cur.people.splice(Number(b.dataset.index), 1); redraw(); },
    'fac-up'(b) { keepForm(); const i = Number(b.dataset.index); [cur.people[i - 1], cur.people[i]] = [cur.people[i], cur.people[i - 1]]; redraw(); },
    async 'fac-photo'(b) {
      keepForm();
      try { const r = await uploadOne(); if (!r) return; Object.assign(cur.people[Number(b.dataset.index)], { mediaId: r.id, photoUrl: r.url, photoPath: undefined }); redraw(); toast('Đã tải ảnh – bấm Lưu', 'ok'); } catch (e) { toast(e.message, 'error'); }
    },
    'fac-photo-del'(b) { keepForm(); Object.assign(cur.people[Number(b.dataset.index)], { mediaId: undefined, photoUrl: null, photoPath: undefined }); redraw(); },
    async 'fac-cover'() { keepForm(); try { const r = await uploadOne(); if (!r) return; cur.coverMediaId = r.id; cur.coverUrl = r.url; redraw(); } catch (e) { toast(e.message, 'error'); } },
    'fac-cover-del'() { keepForm(); cur.coverMediaId = null; cur.coverUrl = null; redraw(); },
    async 'fac-gadd'() {
      keepForm();
      const files = await admin.pickFiles({ multiple: true });
      for (const file of files.slice(0, 24 - cur.gallery.length)) {
        try { toast(`Đang tải ${file.name}…`); const r = await admin.uploadImage(file, { purpose: 'MAJOR' }); cur.gallery.push({ id: r.id, url: r.url, caption: '' }); } catch (e) { toast(e.message, 'error'); }
      }
      redraw();
    },
    'fac-gdel'(b) { keepForm(); cur.gallery.splice(Number(b.dataset.index), 1); redraw(); },
    async 'fac-ai'(b) {
      const text = $('#fac-ai-text').value.trim();
      if (text.length < 30) { toast('Dán đoạn giới thiệu khoa trước', 'error'); return; }
      b.disabled = true; toast('AI đang đọc…');
      try {
        keepForm();
        const r = await apiClient.post('/api/admin/faculties/ai-parse', { text });
        for (const k of ['founded', 'location', 'phone', 'email', 'intro']) if (r[k]) cur[k] = r[k];
        if (r.orientations?.length) cur.orientations = r.orientations;
        if (r.achievements?.length) cur.achievements = r.achievements;
        // Người AI tìm thấy: thêm người chưa có (theo họ tên), giữ ảnh của người đã có.
        for (const p of r.people || []) if (!cur.people.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) cur.people.push(p);
        redraw(); toast('AI đã điền – xem lại rồi bấm Lưu', 'ok');
      } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    async 'fac-save'() {
      keepForm();
      try {
        const saved = await apiClient.put(`/api/admin/faculties/${encodeURIComponent(cur.name)}`, {
          founded: cur.founded, location: cur.location, phone: cur.phone, email: cur.email, websiteUrl: cur.websiteUrl, intro: cur.intro,
          orientations: cur.orientations, achievements: cur.achievements, coverMediaId: cur.coverMediaId,
          gallery: cur.gallery.map((g) => ({ id: g.id, caption: g.caption })),
          people: cur.people.filter((p) => p.name.trim()).map((p) => ({ group: p.group, title: p.title, name: p.name, mediaId: p.mediaId, photoPath: p.photoPath })),
        });
        toast(`Đã lưu Khoa ${saved.name} (${saved.completeness}% đầy đủ)`, 'ok');
        admin.markClean(); $('#tab').dataset.fac = saved.name; admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
