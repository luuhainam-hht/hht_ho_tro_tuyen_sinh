/**
 * Tab "Lộ trình học tập" (LEVEL_MANAGE – Phòng Tuyển sinh, Quản trị): cấu hình sơ đồ cây lộ trình (kèm mốc nhận bằng theo tuổi) trên trang Lộ trình học tập
 * và tab "Lộ trình" của từng ngành, có XEM TRƯỚC ngay bên dưới.
 *  - Từng hệ: trình độ đầu vào (lớp 9 / lớp 12 / đã có bằng), học tiếp lên hệ nào, có liên thông Đại học sau hệ này,
 *    thời gian hiển thị, ghi chú trên nút.
 *  - Nút "Liên thông Đại học" và "Đi làm": tên + mô tả (lưu ở Nội dung trang web).
 *  - Nội dung học từng hệ, nghề nghiệp, thu nhập của mỗi ngành: sửa ở Ngành học › Sửa.
 */
(function () {
  'use strict';
  const EDU = { THCS: 'Lớp 9', THPT: 'Lớp 12', HIGHER: 'Đã có bằng' };
  let levels = [];
  let content = {};

  const stepsText = (l) => (l.roadmapSteps || []).map((x) => `${String(x.years).replace('.', ',')} | ${x.text}`).join('\n');
  /** "2 | Nhận bằng Trung cấp" (mỗi dòng một mốc; số năm tính từ lúc vào học, 1,5 = một năm rưỡi). */
  function parseSteps(text, name) {
    return String(text || '').split('\n').map((x) => x.trim()).filter(Boolean).map((line, i) => {
      const m = /^(\d+(?:[.,]\d+)?)\s*(?:năm)?\s*[|:–-]\s*(.+)$/i.exec(line);
      if (!m) throw new Error(`Hệ ${name}, mốc ${i + 1}: ghi dạng "2 | Nhận bằng Trung cấp"`);
      return { years: Number(m[1].replace(',', '.')), text: m[2].trim() };
    });
  }
  function levelRow(l) {
    return el('tr', { 'data-code': l.code, class: l.isActive ? '' : 'muted' },
      el('td', {}, el('strong', {}, l.shortName), el('div', { class: 'tiny muted' }, `${l.abbr} · ${l.code}`), l.isActive ? null : el('span', { class: 'badge' }, 'Đang ẩn')),
      el('td', {}, Object.entries(EDU).map(([k, v]) => el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-f': 'educationLevels', value: k, checked: l.educationLevels.includes(k) }), v))),
      el('td', {}, levels.filter((x) => x.code !== l.code).map((x) => el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-f': 'nextLevels', value: x.code, checked: (l.nextLevels || []).includes(x.code) }), x.shortName))),
      el('td', {}, el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-f': 'universityPath', checked: l.universityPath === true }), 'Có')),
      el('td', {}, el('input', { 'data-f': 'roadmapDuration', value: l.roadmapDuration || '', maxlength: '60', placeholder: 'vd: 2 năm', 'aria-label': `Thời gian ${l.shortName}` })),
      el('td', {}, el('textarea', { 'data-f': 'roadmapSteps', rows: '4', placeholder: '2 | Nhận bằng Trung cấp\n3 | Nhận bằng tốt nghiệp THPT', 'aria-label': `Các mốc ${l.shortName}` }, stepsText(l))),
      el('td', {}, el('textarea', { 'data-f': 'roadmapNote', rows: '2', maxlength: '300', placeholder: l.description ? l.description.slice(0, 80) : 'Ghi chú ngắn hiện trên nút', 'aria-label': `Ghi chú ${l.shortName}` }, l.roadmapNote || '')));
  }

  async function preview() {
    const box = $('#rm-preview');
    if (!box) return;
    const edu = $('#rm-edu').value; const major = $('#rm-major').value;
    try {
      const data = await apiClient.get(`/api/handbook/roadmap${major ? `?major=${encodeURIComponent(major)}` : ''}`);
      hhtRoadmap.render(box, data, edu);
    } catch (e) { box.replaceChildren(el('p', { class: 'note' }, e.message)); }
  }

  admin.register({
    id: 'roadmap', title: 'Lộ trình học tập', perm: 'LEVEL_MANAGE', events: ['LEVELS_UPDATED', 'CATALOG_UPDATED'],
    async render(root) {
      const [lv, sc, rm] = await Promise.all([
        apiClient.get('/api/admin/catalog/levels'),
        admin.can('SITE_CONTENT') ? apiClient.get('/api/admin/site-content') : Promise.resolve({ items: [] }),
        apiClient.get('/api/handbook/roadmap'),
      ]);
      levels = lv.levels;
      content = Object.fromEntries(sc.items.filter((i) => i.key.startsWith('roadmap.')).map((i) => [i.key, i]));
      const txt = (key, label, area = false) => {
        const i = content[key];
        if (!i) return null;
        return el('label', {}, label, area
          ? el('textarea', { 'data-cms-key': key, 'data-initial': i.value, rows: '2', maxlength: '600', placeholder: i.defaultValue }, i.value)
          : el('input', { 'data-cms-key': key, 'data-initial': i.value, value: i.value, maxlength: '100', placeholder: i.defaultValue }));
      };
      const groups = new Map();
      for (const m of rm.majors) { if (!groups.has(m.faculty)) groups.set(m.faculty, []); groups.get(m.faculty).push(m); }
      root.replaceChildren(
        el('p', { class: 'small' }, 'Sơ đồ cây vẽ từ dưới lên: trình độ của thí sinh → các hệ được học (theo cột "Đầu vào", mỗi hệ ghi các mốc nhận bằng theo tuổi) → hệ học tiếp → Liên thông Đại học → Đi làm. Sửa bảng dưới rồi bấm "Lưu sơ đồ", phần Xem trước cập nhật ngay. Nội dung học từng hệ, nghề nghiệp, thu nhập của mỗi ngành sửa ở ',
          el('a', { href: '#', 'data-action': 'tab', 'data-tab': 'majors' }, 'Ngành học › Sửa'), '.'),
        el('form', { class: 'panel', 'data-action': 'roadmap-save' },
          el('h3', {}, 'Các hệ trên sơ đồ'),
          admin.table(['Hệ', 'Đầu vào (ai học được)', 'Học tiếp lên', 'Liên thông ĐH sau hệ này', 'Thời gian hiển thị', 'Các mốc (số năm | việc đạt được)', 'Ghi chú trên nút'], levels.map(levelRow)),
          el('p', { class: 'hint' }, 'Các mốc: mỗi dòng một mốc, số năm tính từ lúc vào học – sơ đồ tự đổi ra tuổi (lớp 9 = 15 tuổi, lớp 12 = 18 tuổi). Vd hệ 9+: "2 | Nhận bằng Trung cấp", "3 | Thi & nhận bằng tốt nghiệp THPT", "4 | Nhận bằng Cao đẳng chính quy", "5 | Nhận bằng Đại học". Để trống = lấy theo thời gian học. Thời gian hiển thị dùng khi chưa chọn ngành.'),
          admin.can('SITE_CONTENT') ? [el('h3', { class: 'mt-m' }, 'Nút trên cùng'),
            el('div', { class: 'form-grid' },
              el('div', {}, txt('roadmap.university.title', 'Tên nút liên thông'), txt('roadmap.university.text', 'Mô tả', true)),
              el('div', {}, txt('roadmap.career.title', 'Tên nút việc làm'), txt('roadmap.career.text', 'Mô tả (khi chưa chọn ngành)', true))),
            el('div', { class: 'form-grid' }, txt('lo-trinh.title', 'Tiêu đề trang Lộ trình'), txt('lo-trinh.lede', 'Lời giới thiệu trang', true))] : null,
          el('div', { class: 'btn-row mt-m' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu sơ đồ'),
            el('a', { class: 'btn', href: '/lo-trinh.html', target: '_blank', rel: 'noopener' }, 'Xem trang Lộ trình ↗'))),
        el('section', { class: 'panel mt-m' },
          el('div', { class: 'toolbar' }, el('h3', { class: 'mb-0' }, 'Xem trước'),
            el('label', {}, 'Trình độ ', el('select', { id: 'rm-edu', 'data-action': 'roadmap-preview' }, Object.entries({ THCS: 'Tốt nghiệp lớp 9', THPT: 'Tốt nghiệp lớp 12', HIGHER: 'Đã có bằng' }).map(([k, v]) => el('option', { value: k }, v)))),
            el('label', {}, 'Ngành ', el('select', { id: 'rm-major', 'data-action': 'roadmap-preview' }, el('option', { value: '' }, 'Lộ trình chung'),
              [...groups].map(([f, list]) => el('optgroup', { label: f }, list.map((m) => el('option', { value: m.code }, m.name))))))),
          el('div', { id: 'rm-preview', class: 'roadmap-host' })));
      $('#rm-edu').addEventListener('change', preview);
      $('#rm-major').addEventListener('change', preview);
      preview();
    },
  });

  actionDelegate.register({
    'roadmap-preview': () => {},
    async 'roadmap-save'(form) {
      let changed = 0;
      try {
        for (const tr of $$('tr[data-code]', form)) {
          const code = tr.dataset.code;
          const cur = levels.find((l) => l.code === code);
          const body = {
            educationLevels: $$('[data-f="educationLevels"]:checked', tr).map((x) => x.value),
            nextLevels: $$('[data-f="nextLevels"]:checked', tr).map((x) => x.value),
            universityPath: $('[data-f="universityPath"]', tr).checked,
            roadmapDuration: $('[data-f="roadmapDuration"]', tr).value.trim(),
            roadmapNote: $('[data-f="roadmapNote"]', tr).value.trim(),
            roadmapSteps: parseSteps($('[data-f="roadmapSteps"]', tr).value, cur.shortName),
          };
          const same = JSON.stringify([...cur.educationLevels].sort()) === JSON.stringify([...body.educationLevels].sort())
            && JSON.stringify([...(cur.nextLevels || [])].sort()) === JSON.stringify([...body.nextLevels].sort())
            && cur.universityPath === body.universityPath && (cur.roadmapDuration || '') === body.roadmapDuration && (cur.roadmapNote || '') === body.roadmapNote
            && JSON.stringify(cur.roadmapSteps || []) === JSON.stringify([...body.roadmapSteps].sort((a, b) => a.years - b.years));
          if (same) continue;
          if (!body.educationLevels.length) throw new Error(`Hệ ${cur.shortName}: chọn ít nhất một trình độ đầu vào`);
          await apiClient.put(`/api/admin/catalog/levels/${encodeURIComponent(code)}`, body);
          changed += 1;
        }
        const cms = $$('[data-cms-key]', form).filter((x) => x.value.trim() !== (x.dataset.initial || '').trim());
        if (cms.length) {
          await apiClient.put('/api/admin/site-content', { entries: Object.fromEntries(cms.map((x) => [x.dataset.cmsKey, x.value])) });
          try { localStorage.removeItem('hht.content.v1'); } catch { /* */ }
          changed += cms.length;
        }
        toast(changed ? 'Đã lưu sơ đồ lộ trình' : 'Chưa có thay đổi nào', changed ? 'ok' : 'info');
        if (changed) admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
