/**
 * Hai tab quản trị dữ liệu cẩm nang:
 *  - "Ngành học" (MAJOR_MANAGE): Phòng Tuyển sinh sửa mọi khoa; Cán bộ Khoa chỉ thấy/sửa/thêm ngành của khoa mình.
 *  - "Thông tin tuyển sinh" (ADMISSION_INFO): hồ sơ, đợt nhận hồ sơ, hướng dẫn đăng ký, liên hệ,
 *    giải thích hệ đào tạo / hỗ trợ học phí; kèm tham số liên hệ chung (CONTACT_CONFIG).
 * Máy chủ kiểm tra lại quyền và phạm vi khoa ở mọi thao tác.
 */
(function () {
  'use strict';
  // Hệ tuyển sinh do Phòng Tuyển sinh quản lý (tab Thông tin tuyển sinh › Hệ tuyển sinh); nạp cùng danh sách ngành.
  let LEVELS = [];
  const levelCols = (m = null) => LEVELS.filter((l) => l.isActive || (m && (m.levels || []).includes(l.code)) || majors.some((x) => (x.levels || []).includes(l.code)));
  const pct = (s) => { const m = /(\d{1,3})\s*%?/.exec(s || ''); return m ? Number(m[1]) : 0; };
  const vnd = (n) => (n ? `${Number(n).toLocaleString('vi-VN')} đ` : '–');

  // =====================================================================
  // Tab Ngành học
  // =====================================================================
  let majors = [];
  let majorScope = null;
  let allFaculties = [];
  let canDeleteMajor = false;

  /** Nhãn trạng thái chỉ tiêu: vàng "Còn N suất", đỏ "Đủ chỉ tiêu". */
  function quotaBadge(q) {
    if (!q || q.status === 'NONE') return null;
    if (q.status === 'FULL') return el('span', { class: 'badge badge--stop' }, 'Đủ chỉ tiêu');
    if (q.status === 'WARN') return el('span', { class: 'badge badge--warn' }, `Còn ${q.remaining} suất`);
    return el('span', { class: 'badge badge--go' }, `Còn ${q.remaining}/${q.limit}`);
  }

  function studentShare(m) { return Math.max(0, 100 - pct(m.state_support) - pct(m.enterprise_support)); }

  // ---------- Bảng thông tin tuyển sinh theo hệ (cột = các hệ trong danh mục) ----------
  const programLevels = (d) => LEVELS.filter((l) => l.isActive || (d.programs || []).some((p) => p.level === l.code))
    .map((l) => [l.code, l.abbr === l.shortName ? l.shortName : `${l.abbr} – ${l.shortName}`, l.isActive]);
  const PROGRAM_ROWS = [
    ['quotaCs1', 'quota_cs1', 'Chỉ tiêu – Cơ sở 1', 'number'],
    ['quotaCs2', 'quota_cs2', 'Chỉ tiêu – Cơ sở 2', 'number'],
    ['quotaCs3', 'quota_cs3', 'Chỉ tiêu – Cơ sở 3', 'number'],
    ['duration', 'duration', 'Thời gian học', 'text', 'vd: Khoảng 3 năm'],
    ['tuitionMin', 'tuition_min', 'Học phí từ (đ/tháng)', 'money'],
    ['tuitionMax', 'tuition_max', 'Học phí đến (đ/tháng)', 'money'],
    ['tuitionNote', 'tuition_note', 'Ghi chú học phí', 'text', 'vd: Miễn 100% giai đoạn TC'],
    ['methods', 'methods', 'Phương thức xét tuyển', 'area', 'vd: Xét học bạ THPT'],
    ['note', 'note', 'Ghi chú khác', 'text'],
    ['studyContent', 'study_content', 'Nội dung học ở hệ này (tab Tuyển sinh, Lộ trình)', 'area', 'vd: Năm 1 học cơ sở ngành…'],
  ];

  /** Lưới nhập: cột = hệ, hàng = chỉ tiêu CS1/2/3, thời gian, học phí, phương thức. Bỏ "Có tuyển" = xóa hệ đó. */
  function programGrid(d) {
    const PROGRAM_LEVELS = programLevels(d);
    const byLevel = Object.fromEntries((d.programs || []).map((p) => [p.level, p]));
    const input = ([field, col, label, type, placeholder], level) => {
      const v = byLevel[level]?.[col] ?? '';
      const name = `p_${level}_${field}`;
      const common = { name, 'aria-label': `${label} – ${PROGRAM_LEVELS.find(([k]) => k === level)[1]}`, 'data-level': level };
      if (type === 'area') return el('textarea', { ...common, rows: field === 'studyContent' ? '3' : '2', maxlength: field === 'studyContent' ? '2000' : '500', placeholder: placeholder || '' }, v);
      if (type === 'number') return el('input', { ...common, type: 'number', min: '0', max: '100000', inputmode: 'numeric', value: v });
      if (type === 'money') return el('input', { ...common, type: 'number', min: '0', step: '1000', inputmode: 'numeric', value: v });
      return el('input', { ...common, maxlength: field === 'tuitionNote' ? '300' : '150', placeholder: placeholder || '', value: v });
    };
    const table = el('table', { class: 'program-grid' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Hệ tuyển sinh'),
        PROGRAM_LEVELS.map(([k, label, active]) => el('th', { scope: 'col' },
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'levels', value: k, checked: Boolean(byLevel[k]) }), label),
          active ? null : el('span', { class: 'tiny muted' }, 'Hệ đang tạm ẩn'))))),
      el('tbody', {}, PROGRAM_ROWS.map((r) => el('tr', {}, el('th', { scope: 'row' }, r[2]), PROGRAM_LEVELS.map(([k]) => el('td', {}, input(r, k)))))));
    const sync = () => PROGRAM_LEVELS.forEach(([k]) => {
      const on = table.querySelector(`input[name="levels"][value="${k}"]`).checked;
      table.querySelectorAll(`[data-level="${k}"]`).forEach((x) => { x.disabled = !on; });
    });
    table.addEventListener('change', (e) => { if (e.target.name === 'levels') sync(); });
    sync();
    return el('fieldset', {}, el('legend', {}, 'Thông tin tuyển sinh theo hệ'),
      el('p', { class: 'hint' }, 'Tích ô ở hệ ngành này tuyển. Hiện thành bảng trên trang chi tiết ngành; trợ lý dùng ngay sau khi lưu. Thêm/sửa/xóa hệ ở tab "Thông tin tuyển sinh › Hệ tuyển sinh".'),
      el('div', { class: 'table-wrap' }, table));
  }

  function programsFromForm(f) {
    const fd = new FormData(f);
    return fd.getAll('levels').map((level) => {
      const p = { level };
      for (const [field, , , type] of PROGRAM_ROWS) {
        const raw = (fd.get(`p_${level}_${field}`) ?? '').toString().trim();
        p[field] = raw === '' ? null : (type === 'number' || type === 'money' ? Number(raw) : raw);
      }
      return p;
    });
  }

  // ---------- Giới thiệu chi tiết ngành + ảnh (trang chi tiết ngành) ----------
  const TRAINING = { FULLTIME: 'Chính quy tập trung', WORK_STUDY: 'Vừa học vừa làm', SHORT_COURSE: 'Ngắn hạn, chứng chỉ nghề' };
  const WORK = { WORKSHOP: 'Xưởng, nhà máy, thiết bị', OFFICE: 'Văn phòng, máy tính', PEOPLE: 'Gặp gỡ, phục vụ con người', OUTDOOR: 'Ngoài trời, trang trại', CREATIVE: 'Studio, sáng tạo' };
  const joinLines = (a) => (Array.isArray(a) ? a.join('\n') : '');
  let media = { cover: null, gallery: [] };

  function mediaBox() {
    const box = el('div', { id: 'major-media' });
    const render = () => box.replaceChildren(
      el('div', { class: 'btn-row' },
        el('div', {}, el('span', { class: 'setting-name' }, 'Ảnh đại diện (ảnh bìa)'),
          media.cover ? el('div', { class: 'thumb-item' }, el('img', { src: media.cover.url, alt: '' }), el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'media-cover-remove' }, 'Bỏ ảnh bìa'))
            : el('p', { class: 'hint' }, 'Chưa có ảnh bìa')),
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'media-cover' }, media.cover ? 'Đổi ảnh bìa' : 'Tải ảnh bìa')),
      el('span', { class: 'setting-name mt-s' }, `Thư viện ảnh (${media.gallery.length}/24) – xưởng, lớp học, sinh viên thực tập…`),
      el('div', { class: 'thumb-row mt-xs' }, media.gallery.map((g, i) => el('div', { class: 'thumb-item' },
        el('img', { src: g.url, alt: '' }),
        el('input', { value: g.caption || '', placeholder: 'Chú thích', maxlength: '200', 'data-gallery-caption': String(i), 'aria-label': 'Chú thích ảnh' }),
        el('div', { class: 'btn-row' },
          i > 0 ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'media-left', 'data-index': String(i), title: 'Lên trước' }, '←') : null,
          el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'media-remove', 'data-index': String(i) }, 'Xóa'))))),
      el('button', { type: 'button', class: 'btn btn--sm mt-xs', 'data-action': 'media-add' }, '+ Thêm ảnh'));
    box.render = render;
    render();
    return box;
  }

  function detailFieldset(d) {
    media = {
      cover: d.cover_media_id ? { id: d.cover_media_id, url: `/api/media/${d.cover_media_id}` } : null,
      gallery: (Array.isArray(d.gallery) ? d.gallery : []).map((g) => ({ id: g.id, url: `/api/media/${g.id}`, caption: g.caption || '' })),
    };
    const area = (name, label, value, rows = 3, hint = '') => el('label', {}, label, el('textarea', { name, rows: String(rows), maxlength: name === 'description' || name === 'facilities' ? '3000' : '8000' }, value || ''), hint ? el('span', { class: 'hint' }, hint) : null);
    const mil = (n) => (n ? String(n / 1e6) : '');
    return el('fieldset', { class: 'detail-box' }, el('legend', {}, 'Giới thiệu chi tiết ngành (trang chi tiết ngành)'),
      el('p', { class: 'hint' }, 'Hiện ở các tab Tổng quan, Chương trình học, Hình ảnh của trang chi tiết ngành; trợ lý dùng ngay sau khi lưu. Ô "mỗi dòng một ý": xuống dòng để tách ý.'),
      area('description', 'Giới thiệu ngành', d.description, 4),
      el('div', { class: 'form-grid' },
        area('highlights', 'Điểm nổi bật (mỗi dòng một ý)', joinLines(d.highlights), 4),
        area('careerPaths', 'Cơ hội việc làm (mỗi dòng một vị trí)', joinLines(d.career_paths), 4)),
      el('div', { class: 'form-grid' },
        area('curriculum', 'Chương trình học (mỗi dòng một kỳ/khối, vd "Học kỳ 1: …")', joinLines(d.curriculum), 5),
        area('skills', 'Kỹ năng đạt được (mỗi dòng một ý)', joinLines(d.skills), 5)),
      area('facilities', 'Cơ sở vật chất, môi trường học', d.facilities, 2),
      el('div', { class: 'admin-form-grid-3' },
        el('label', {}, 'Thu nhập khởi điểm từ (triệu đ/tháng)', el('input', { name: 'salaryMin', type: 'number', min: '0', max: '500', step: '0.5', value: mil(d.salary_min) })),
        el('label', {}, 'đến (triệu đ/tháng)', el('input', { name: 'salaryMax', type: 'number', min: '0', max: '500', step: '0.5', value: mil(d.salary_max) })),
        el('div', {}, el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'jobPlacement', checked: Boolean(d.job_placement) }), 'Doanh nghiệp tuyển dụng ngay sau tốt nghiệp'),
          el('input', { name: 'placementNote', value: d.placement_note || '', maxlength: '500', placeholder: 'vd: giới thiệu việc làm tại Toyota, Samsung…', 'aria-label': 'Ghi chú tuyển dụng' }))),
      el('div', { class: 'form-grid' },
        el('fieldset', {}, el('legend', {}, 'Hình thức đào tạo'), el('div', { class: 'btn-row' }, Object.entries(TRAINING).map(([k, v]) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'trainingForms', value: k, checked: (d.training_forms || ['FULLTIME']).includes(k) }), v)))),
        el('fieldset', {}, el('legend', {}, 'Môi trường làm việc (dùng cho khảo sát gợi ý ngành)'), el('div', { class: 'btn-row' }, Object.entries(WORK).map(([k, v]) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'workStyles', value: k, checked: (d.work_styles || []).includes(k) }), v))))),
      el('fieldset', {}, el('legend', {}, 'Hình ảnh'), mediaBox()),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'profileIsSample', checked: d.profile_is_sample === true }), 'Hiện ghi chú "mô tả mang tính tham khảo, đang hoàn thiện" (bỏ chọn khi nội dung đã chính thức)'));
  }

  /** Ô chọn khoa: danh sách xổ xuống đủ các khoa (đổi khoa cho ngành), thêm mục "Khoa khác…" để gõ tên khoa mới. */
  function facultyPicker(current) {
    const list = [...new Set([...allFaculties, current].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
    const other = el('input', { name: 'facultyNew', maxlength: '120', placeholder: 'Tên khoa mới', class: current ? 'hidden mt-s' : 'hidden mt-s', 'aria-label': 'Tên khoa mới' });
    const sel = el('select', { name: 'faculty', required: true },
      current ? null : el('option', { value: '' }, '– Chọn khoa –'),
      list.map((f) => el('option', { value: f, selected: f === current }, f)),
      el('option', { value: '__new' }, '+ Khoa khác (gõ tên)…'));
    sel.addEventListener('change', () => { other.classList.toggle('hidden', sel.value !== '__new'); if (sel.value === '__new') other.focus(); });
    return el('label', {}, 'Khoa', sel, other,
      current ? el('span', { class: 'hint' }, 'Chọn khoa khác để chuyển ngành sang khoa đó') : null);
  }

  function majorEditor(m = null) {
    const creating = !m;
    const d = m || { levels: [], programs: [], is_active: true, faculty: majorScope || '' };
    const facultyField = majorScope
      ? el('label', {}, 'Khoa', el('input', { name: 'faculty', value: majorScope, disabled: true }), el('span', { class: 'hint' }, 'Cán bộ Khoa chỉ quản lý ngành của khoa mình'))
      : facultyPicker(d.faculty || '');
    const preview = el('p', { class: 'small muted mb-0', id: 'support-preview' });
    const form = el('form', { class: 'form panel mb-m', 'data-action': 'major-save', 'data-code': d.code || '' },
      el('h3', {}, creating ? 'Thêm ngành mới' : `Sửa ngành: ${d.name}`),
      el('div', { class: 'form-grid' },
        creating ? el('label', {}, 'Mã ngành', el('input', { name: 'code', required: true, placeholder: 'vd: 6480201', maxlength: '30' }), el('span', { class: 'hint' }, 'Mã nghề nhà nước hoặc mã nội bộ; không trùng ngành khác'))
          : el('label', {}, 'Mã ngành', el('input', { name: 'newCode', value: d.code, required: true, maxlength: '30' }), el('span', { class: 'hint' }, 'Sửa được: lịch hẹn, hồ sơ, kinh phí của ngành đi theo mã mới')),
        el('label', {}, 'Mã nghề (hiện cho thí sinh)', el('input', { name: 'occupationCode', value: creating ? '' : (d.occupation_code || ''), maxlength: '30', placeholder: 'Để trống = dùng mã ngành' }), el('span', { class: 'hint' }, 'Trung cấp thường đầu 5, Cao đẳng đầu 6')),
        el('label', {}, 'Tên ngành', el('input', { name: 'name', value: d.name || '', required: true, maxlength: '200' })),
        facultyField),
      programGrid(d),
      el('fieldset', { class: 'support-box' }, el('legend', {}, 'Hỗ trợ học phí'),
        el('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Cách tính hỗ trợ học phí' },
          el('label', { class: 'seg-item' }, el('input', { type: 'radio', name: 'supportMode', value: 'BY_TUITION', checked: (d.support_mode || 'BY_TUITION') === 'BY_TUITION' }),
            el('span', {}, el('strong', {}, 'Theo học phí đã nhập ở trên'), el('small', {}, 'Nhập % Nhà nước / Doanh nghiệp hỗ trợ; hệ thống tự tính số tiền theo học phí từng hệ'))),
          el('label', { class: 'seg-item' }, el('input', { type: 'radio', name: 'supportMode', value: 'CUSTOM', checked: d.support_mode === 'CUSTOM' }),
            el('span', {}, el('strong', {}, 'Cách tính khác'), el('small', {}, 'Ghi bằng lời: miễn 100% giai đoạn TC, hỗ trợ theo NĐ…, mức cố định mỗi kỳ…')))),
        el('div', { 'data-support': 'BY_TUITION' },
          el('div', { class: 'admin-form-grid-3' },
            el('label', {}, 'Nhà nước hỗ trợ (%)', el('input', { name: 'stateSupport', value: d.state_support || '', placeholder: 'vd: 70%' })),
            el('label', {}, 'Doanh nghiệp hỗ trợ (%)', el('input', { name: 'enterpriseSupport', value: d.enterprise_support || '', placeholder: 'vd: 30%' })),
            el('div', {}, el('span', { class: 'setting-name' }, 'Sinh viên tự đóng'), preview)),
          el('div', { class: 'support-calc', id: 'support-calc' })),
        el('div', { 'data-support': 'CUSTOM' },
          el('label', {}, 'Mô tả cách hỗ trợ học phí', el('textarea', { name: 'supportCustom', rows: '3', maxlength: '1000', placeholder: 'vd: Miễn 100% học phí giai đoạn Trung cấp (Nghị định 81/2021); giai đoạn Cao đẳng đóng 1.800.000 đ/tháng' }, d.support_custom || ''))),
        el('div', { class: 'mt-xs' }, el('span', { class: 'setting-name' }, 'Hỗ trợ áp dụng cho hệ'),
          el('span', { class: 'hint' }, ' Không tích = mọi hệ của ngành. Vd. chỉ tích CĐ nếu hệ Liên thông không được giảm.'),
          el('div', { class: 'btn-row', id: 'support-levels' }, programLevels(d).map(([code, label]) => el('label', { class: 'check' },
            el('input', { type: 'checkbox', name: 'supportLevels', value: code, checked: (d.support_levels || []).includes(code) }), label)))),
        el('label', { class: 'check mt-xs' }, el('input', { type: 'checkbox', name: 'supportNeedsVerify', checked: Boolean(d.support_needs_verify) }), 'Mức hỗ trợ học phí cần xác minh (hiện ghi chú "cần xác nhận")')),
      el('fieldset', { class: 'quota-box' }, el('legend', {}, 'Giới hạn chỉ tiêu nhận hồ sơ'),
        el('p', { class: 'hint' }, 'Bật khi ngành chỉ nhận một số lượng hồ sơ nhất định. Đủ chỉ tiêu thì thí sinh không chọn được ngành khi đặt lịch; sắp đủ thì hiện cảnh báo vàng "còn N suất".'),
        el('div', { class: 'admin-form-grid-3' },
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'quotaOn', checked: d.quota_limit !== null && d.quota_limit !== undefined }), 'Giới hạn chỉ tiêu ngành này'),
          el('label', {}, 'Số hồ sơ tối đa', el('input', { name: 'quotaLimit', type: 'number', min: '0', max: '100000', value: d.quota_limit ?? '', placeholder: 'vd: 120' }),
            el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'quota-fill' }, 'Lấy theo tổng chỉ tiêu các hệ')),
          el('label', {}, 'Báo vàng khi còn ≤ (suất)', el('input', { name: 'quotaWarnAt', type: 'number', min: '0', max: '100000', value: d.quota_warn_at ?? '', placeholder: 'Để trống = theo cài đặt chung' }))),
        d.quota_status && d.quota_status.status !== 'NONE' ? el('p', { class: 'small mb-0' }, quotaBadge(d.quota_status), ` Đã nhận ${d.quota_status.used}/${d.quota_status.limit} hồ sơ.`) : null),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'recommendPriority', checked: Boolean(d.recommend_priority) }), 'Ưu tiên khi gợi ý ngành cho thí sinh (ngành cần tuyển nhiều)'),
      detailFieldset(d),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isActive', checked: d.is_active !== false }), 'Hiển thị trên trang Ngành học'),
      el('label', {}, 'Ghi chú nội bộ (không hiện cho thí sinh)', el('input', { name: 'internalNote', value: d.internal_note || '', maxlength: '1000' })),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, creating ? 'Thêm ngành' : 'Lưu'), el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'catalog-cancel' }, 'Hủy'),
        !creating && canDeleteMajor ? el('button', { class: 'btn btn--danger btn--sm push-right', type: 'button', 'data-action': 'major-delete', 'data-code': d.code, 'data-name': d.name }, 'Xóa ngành') : null));
    const updatePreview = () => {
      const s = pct(form.stateSupport.value); const e = pct(form.enterpriseSupport.value);
      const sv = 100 - s - e;
      const mode = form.querySelector('input[name="supportMode"]:checked')?.value || 'BY_TUITION';
      $$('[data-support]', form).forEach((x) => { x.hidden = x.dataset.support !== mode; });
      const quotaOn = form.quotaOn.checked;
      form.quotaLimit.disabled = !quotaOn; form.quotaWarnAt.disabled = !quotaOn;
      // Bảng tính số tiền theo TỪNG hệ có nhập học phí ở bảng trên.
      const rows = programsFromForm(form).filter((p) => p.tuitionMin || p.tuitionMax);
      const calc = $('#support-calc', form);
      if (calc) {
        calc.replaceChildren(rows.length && sv >= 0 ? el('table', { class: 'mini-table' },
          el('thead', {}, el('tr', {}, ['Hệ', 'Học phí/tháng', `Nhà nước ${s}%`, `Doanh nghiệp ${e}%`, `Sinh viên đóng ${sv}%`].map((h) => el('th', {}, h)))),
          el('tbody', {}, rows.map((p) => {
            const lo = p.tuitionMin ?? p.tuitionMax; const hi = p.tuitionMax ?? p.tuitionMin;
            const rng = (k) => (lo === hi ? vnd(Math.round((lo * k) / 100)) : `${vnd(Math.round((lo * k) / 100))} – ${vnd(Math.round((hi * k) / 100))}`);
            const lv = LEVELS.find((l) => l.code === p.level);
            return el('tr', {}, el('td', {}, lv ? lv.shortName : p.level), el('td', {}, rng(100)), el('td', {}, rng(s)), el('td', {}, rng(e)), el('td', {}, el('strong', {}, rng(sv))));
          }))) : el('p', { class: 'hint mb-0' }, 'Nhập học phí ở bảng theo hệ phía trên để xem số tiền hỗ trợ từng hệ.'));
      }
      const paid = rows.filter((p) => p.level === 'TRUNG_CAP' || p.level === 'CAO_DANG');
      const mins = paid.map((p) => p.tuitionMin ?? p.tuitionMax).filter(Boolean); const maxs = paid.map((p) => p.tuitionMax ?? p.tuitionMin).filter(Boolean);
      const lo = mins.length ? Math.min(...mins) : 0; const hi = maxs.length ? Math.max(...maxs) : lo;
      preview.textContent = sv < 0 ? 'Tổng hỗ trợ vượt 100% – kiểm tra lại' : `${sv}%${lo ? ` ≈ ${vnd(Math.round((lo * sv) / 100))}${hi !== lo ? ` – ${vnd(Math.round((hi * sv) / 100))}` : ''}/tháng` : ''}`;
    };
    form.addEventListener('input', updatePreview);
    form.addEventListener('change', updatePreview);
    updatePreview();
    return form;
  }

  admin.register({
    id: 'majors', title: 'Ngành học', perm: 'MAJOR_MANAGE', events: ['CATALOG_UPDATED'],
    async render(root) {
      const r = await apiClient.get('/api/admin/catalog/majors');
      majors = r.majors; majorScope = r.scopeFaculty; allFaculties = r.faculties; LEVELS = r.levels || []; canDeleteMajor = Boolean(r.canDelete);
      const LEVEL_ORDER = levelCols().map((l) => [l.code, l.abbr]);
      const fFaculty = root.dataset.majorFaculty || '';
      const fq = (root.dataset.majorQ || '').toLowerCase();
      const shown = majors.filter((m) => (!fFaculty || m.faculty === fFaculty) && (!fq || `${m.name} ${m.code}`.toLowerCase().includes(fq)));
      root.replaceChildren(
        majorScope ? el('p', { class: 'scope-note' }, 'Bạn đang quản lý ngành của ', el('strong', {}, `Khoa ${majorScope}`), '. Ngành mới thêm sẽ thuộc khoa này.') : null,
        el('form', { class: 'toolbar', 'data-action': 'major-filter' },
          majorScope ? null : el('label', {}, 'Khoa', el('select', { name: 'faculty' }, el('option', { value: '' }, 'Tất cả'), allFaculties.map((f) => el('option', { value: f, selected: f === fFaculty }, f)))),
          el('label', {}, 'Tìm', el('input', { name: 'q', value: root.dataset.majorQ || '' })),
          el('button', { class: 'btn btn--sm', type: 'submit' }, 'Lọc'),
          el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'major-new' }, '+ Thêm ngành mới'),
          admin.can('ADMISSION_INFO') ? el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'goto-levels' }, 'Quản lý hệ tuyển sinh') : null),
        el('p', { class: 'small muted' }, `${shown.length}/${majors.length} ngành · `, el('span', { class: 'badge badge--warn' }, 'Còn N suất'), ' = sắp đủ chỉ tiêu, ', el('span', { class: 'badge badge--stop' }, 'Đủ chỉ tiêu'), ' = ngừng nhận hồ sơ ngành đó.'),
        el('datalist', { id: 'major-faculties' }, allFaculties.map((f) => el('option', { value: f }))),
        el('div', { id: 'catalog-editor' }),
        admin.table(['Ngành', 'Khoa', ...LEVEL_ORDER.map(([, s]) => s), 'Chỉ tiêu', 'Học phí/tháng', 'NN', 'DN', 'SV đóng', 'Hiển thị', ''], shown.map((m) => el('tr', {},
          el('td', {}, el('strong', {}, m.name), el('div', { class: 'small muted' }, m.occupation_code || m.code), m.internal_note ? el('div', { class: 'small' }, m.internal_note) : null),
          el('td', { class: 'small' }, m.faculty),
          LEVEL_ORDER.map(([k]) => el('td', { class: 'center' }, m.levels.includes(k) ? el('span', { class: 'tick' }, '✓') : el('span', { class: 'dash' }, '–'))),
          el('td', { class: 'small' }, quotaSummary(m), quotaBadge(m.quota_status)),
          el('td', { class: 'small' }, m.tuition_per_month_min ? `${vnd(m.tuition_per_month_min)}${m.tuition_per_month_max && m.tuition_per_month_max !== m.tuition_per_month_min ? ` – ${vnd(m.tuition_per_month_max)}` : ''}` : '–'),
          el('td', {}, m.state_support || '–'),
          el('td', {}, m.enterprise_support || '–'),
          el('td', {}, m.support_mode === 'CUSTOM' ? el('span', { class: 'small', title: m.support_custom || '' }, 'Cách tính khác') : el('strong', {}, `${studentShare(m)}%`),
            m.support_needs_verify && (m.state_support || m.enterprise_support) ? el('div', { class: 'tiny muted' }, 'cần xác minh') : null),
          el('td', {}, el('span', { class: `badge ${m.is_active ? 'badge--go' : ''}` }, m.is_active ? 'Có' : 'Ẩn')),
          el('td', {}, el('div', { class: 'btn-row nowrap' }, el('button', { class: 'btn btn--sm', 'data-action': 'major-edit', 'data-code': m.code }, 'Sửa'),
            canDeleteMajor ? el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'major-delete', 'data-code': m.code, 'data-name': m.name }, 'Xóa') : null)))), 'Chưa có ngành nào'));
    },
  });

  /** "120 (CS1 80 · CS3 40)" – tổng chỉ tiêu mọi hệ theo cơ sở. */
  function quotaSummary(m) {
    const sum = [1, 2, 3].map((i) => (m.programs || []).reduce((s, p) => s + (p[`quota_cs${i}`] || 0), 0));
    const total = sum.reduce((a, b) => a + b, 0);
    if (!total) return '–';
    return [el('strong', {}, String(total)), el('div', { class: 'tiny muted' }, sum.map((n, i) => (n ? `CS${i + 1}: ${n}` : null)).filter(Boolean).join(' · '))];
  }

  function majorBody(f) {
    const fd = new FormData(f);
    const quotaOn = fd.get('quotaOn') === 'on';
    const body = {
      name: fd.get('name'), description: fd.get('description') || '', internalNote: fd.get('internalNote') ?? '',
      occupationCode: fd.get('occupationCode') ?? '', supportLevels: fd.getAll('supportLevels'),
      highlights: fd.get('highlights') || '', careerPaths: fd.get('careerPaths') || '', curriculum: fd.get('curriculum') || '', skills: fd.get('skills') || '',
      facilities: fd.get('facilities') || '', placementNote: fd.get('placementNote') || '', jobPlacement: fd.get('jobPlacement') === 'on',
      salaryMin: fd.get('salaryMin') === '' ? '' : Math.round(Number(fd.get('salaryMin')) * 1e6), salaryMax: fd.get('salaryMax') === '' ? '' : Math.round(Number(fd.get('salaryMax')) * 1e6),
      trainingForms: fd.getAll('trainingForms'), workStyles: fd.getAll('workStyles'), profileIsSample: fd.get('profileIsSample') === 'on',
      coverMediaId: media.cover ? media.cover.id : null,
      gallery: media.gallery.map((g, i) => ({ id: g.id, caption: (f.querySelector(`[data-gallery-caption="${i}"]`)?.value || '').trim() })),
      programs: programsFromForm(f), stateSupport: fd.get('stateSupport'), enterpriseSupport: fd.get('enterpriseSupport'),
      supportNeedsVerify: fd.get('supportNeedsVerify') === 'on', isActive: fd.get('isActive') === 'on',
      supportMode: fd.get('supportMode') || 'BY_TUITION', supportCustom: fd.get('supportCustom') || '',
      quotaLimit: quotaOn ? (fd.get('quotaLimit') === '' ? '' : Number(fd.get('quotaLimit'))) : '',
      quotaWarnAt: quotaOn && fd.get('quotaWarnAt') !== '' ? Number(fd.get('quotaWarnAt')) : '',
      recommendPriority: fd.get('recommendPriority') === 'on',
    };
    if (quotaOn && body.quotaLimit === '') throw new Error('Nhập số hồ sơ tối đa hoặc bỏ chọn "Giới hạn chỉ tiêu"');
    if (!majorScope) {
      body.faculty = fd.get('faculty') === '__new' ? String(fd.get('facultyNew') || '').trim() : fd.get('faculty');
      if (!body.faculty) throw new Error('Chọn khoa hoặc gõ tên khoa mới');
    }
    if (fd.get('code')) body.code = fd.get('code');
    if (fd.get('newCode')) body.newCode = String(fd.get('newCode')).trim();
    return body;
  }

  // =====================================================================
  // Tab Thông tin tuyển sinh
  // =====================================================================
  const VIEWS = [
    { id: 'DOC_CHECKLIST', label: 'Hồ sơ (trang Hồ sơ)' },
    { id: 'SCHEDULE', label: 'Đợt nhận hồ sơ / lịch' },
    { id: 'ONLINE_GUIDE_STEP', label: 'Hướng dẫn đăng ký' },
    { id: 'CONTACT', label: 'Liên hệ' },
    { id: 'INFO', label: 'Giải thích hệ & học phí' },
    { id: 'LEVELS', label: 'Hệ tuyển sinh' },
  ];
  let levelData = null;
  const EDU = { THCS: 'Tốt nghiệp THCS (lớp 9)', THPT: 'Tốt nghiệp THPT (lớp 12)', HIGHER: 'Đã có bằng TC/CĐ/ĐH' };

  function levelEditor(l = null) {
    const d = l || { isActive: true, educationLevels: ['THCS', 'THPT', 'HIGHER'] };
    return el('form', { class: 'form panel mb-m', 'data-action': 'level-save', 'data-code': l ? l.code : '' },
      el('h3', {}, l ? `Sửa hệ: ${l.shortName}` : 'Thêm hệ tuyển sinh'),
      el('div', { class: 'admin-form-grid-3' },
        el('label', {}, 'Tên viết tắt (cột bảng)', el('input', { name: 'abbr', value: d.abbr || '', required: true, maxlength: '20', placeholder: 'vd: LT' })),
        el('label', {}, 'Tên ngắn', el('input', { name: 'shortName', value: d.shortName || '', required: true, maxlength: '60', placeholder: 'vd: Liên thông' })),
        el('label', {}, 'Tên đầy đủ', el('input', { name: 'name', value: d.name || '', required: true, maxlength: '150', placeholder: 'vd: Liên thông Trung cấp lên Cao đẳng' }))),
      el('div', { class: 'form-grid' },
        l ? el('label', {}, 'Mã hệ', el('input', { value: l.code, disabled: true }), el('span', { class: 'hint' }, 'Mã không đổi sau khi tạo'))
          : el('label', {}, 'Mã hệ (không bắt buộc)', el('input', { name: 'code', maxlength: '30', placeholder: 'Tự sinh từ tên viết tắt', class: 'upper' }), el('span', { class: 'hint' }, 'Chữ in hoa không dấu, số, gạch dưới')),
        el('label', {}, 'Thứ tự cột', el('input', { name: 'orderNo', type: 'number', min: '0', max: '1000', value: d.orderNo ?? '' }))),
      el('fieldset', {}, el('legend', {}, 'Trình độ đầu vào được học hệ này (dùng cho Gợi ý ngành)'),
        el('div', { class: 'btn-row' }, Object.entries(EDU).map(([k, v]) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'educationLevels', value: k, checked: d.educationLevels.includes(k) }), v)))),
      el('fieldset', {}, el('legend', {}, 'Học tiếp lên hệ nào (vẽ sơ đồ cây Lộ trình học tập)'),
        el('div', { class: 'btn-row' }, (levelData?.levels || []).filter((x) => !l || x.code !== l.code).map((x) => el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'nextLevels', value: x.code, checked: (d.nextLevels || []).includes(x.code) }), x.shortName))),
        el('span', { class: 'hint' }, 'Ví dụ: Sơ cấp → Trung cấp; Trung cấp → Cao đẳng. Để trống nếu hệ này là bậc cuối (Cao đẳng nối tiếp "Liên thông Đại học").')),
      el('label', {}, 'Giới thiệu hệ (trợ lý dùng để giải thích)', el('textarea', { name: 'description', rows: '3', maxlength: '2000' }, d.description || '')),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isActive', checked: d.isActive !== false }), 'Đang tuyển (bỏ chọn để tạm ẩn khỏi trang tuyển sinh)'),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, l ? 'Lưu' : 'Thêm hệ'), el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'catalog-cancel' }, 'Hủy')));
  }

  function levelsView() {
    const { levels, usage, canManage } = levelData;
    return [
      el('p', { class: 'small muted' }, 'Danh sách hệ hiện thành các cột trong bảng ngành (trang tuyển sinh và trang quản trị) và trong bảng "Thông tin tuyển sinh theo hệ" của từng ngành.'),
      canManage ? el('div', { class: 'toolbar' }, el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'level-new' }, '+ Thêm hệ tuyển sinh')) : null,
      el('div', { id: 'catalog-editor' }),
      admin.table(['Thứ tự', 'Viết tắt', 'Tên ngắn / đầy đủ', 'Đầu vào', 'Số ngành tuyển', 'Trạng thái', ''], levels.map((l) => el('tr', {},
        el('td', {}, String(l.orderNo)),
        el('td', {}, el('strong', {}, l.abbr), el('div', { class: 'tiny muted' }, l.code)),
        el('td', {}, el('strong', {}, l.shortName), el('div', { class: 'small muted' }, l.name), l.description ? el('div', { class: 'tiny muted' }, l.description.slice(0, 140)) : null),
        el('td', { class: 'small' }, l.educationLevels.map((e) => EDU[e]?.split(' (')[0] || e).join(', '),
          l.nextLevels?.length ? el('div', { class: 'tiny muted' }, `Học tiếp: ${l.nextLevels.map((c) => levelData.levels.find((x) => x.code === c)?.shortName || c).join(', ')}`) : null),
        el('td', {}, String(usage[l.code] || 0)),
        el('td', {}, el('span', { class: `badge ${l.isActive ? 'badge--go' : ''}` }, l.isActive ? 'Đang tuyển' : 'Tạm ẩn')),
        el('td', {}, canManage ? el('div', { class: 'btn-row nowrap' },
          el('button', { class: 'btn btn--sm', 'data-action': 'level-edit', 'data-code': l.code }, 'Sửa'),
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'level-delete', 'data-code': l.code, 'data-name': l.shortName }, 'Xóa')) : el('span', { class: 'tiny muted' }, 'Chỉ xem')))), 'Chưa có hệ nào'),
    ];
  }
  const SCHEDULE_STATUS = { ONGOING: ['Đang diễn ra', 'badge--go'], UPCOMING: ['Sắp tới', 'badge--wait'], PAST: ['Đã qua', ''], UNKNOWN: ['Không có ngày', ''] };
  let items = [];
  let meta = null;
  let itemMajors = [];      // ngành được phép gắn mục (Cán bộ Khoa: chỉ ngành của khoa mình)
  let itemScope = null;     // tên khoa nếu người dùng là Cán bộ Khoa
  let canManageDocs = false; // danh mục giấy tờ: chỉ Phòng Tuyển sinh + Quản trị hệ thống sửa
  const docAudience = () => $('#tab')?.dataset.docAudience || Object.keys(meta?.audiences || {})[0] || 'CHINH_QUY';
  const docsOf = (aud) => items.filter((i) => i.kind === 'DOC_CHECKLIST' && i.audience === aud).sort((a, b) => (a.order_no || 0) - (b.order_no || 0) || a.id - b.id);

  function scheduleStatus(i) {
    if (!i.date_from && !i.date_to) return 'UNKNOWN';
    const today = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const from = i.date_from ? String(i.date_from).slice(0, 10) : null;
    const to = i.date_to ? String(i.date_to).slice(0, 10) : from;
    if (to && to < today) return 'PAST';
    if (from && from > today) return 'UPCOMING';
    return 'ONGOING';
  }

  const groupsOf = (kind) => [...new Set(items.filter((i) => i.kind === kind).map((i) => i.audience))];

  function itemEditor(kind, i = null) {
    const creating = !i;
    const pool = kind === 'DOC_CHECKLIST' ? docsOf(docAudience()) : items.filter((x) => x.kind === kind);
    const d = i || { is_active: true, is_mandatory: true, audience: kind === 'DOC_CHECKLIST' ? docAudience() : '', order_no: (Math.max(0, ...pool.map((x) => x.order_no || 0)) + 1) };
    const isInfo = kind === 'LEVEL_INFO' || kind === 'SUPPORT_INFO';
    const fields = [];
    if (kind === 'DOC_CHECKLIST') {
      fields.push(el('div', { class: 'form-grid' },
        el('label', {}, 'Đối tượng', el('select', { name: 'audience' }, Object.entries(meta.audiences).map(([k, v]) => el('option', { value: k, selected: k === d.audience }, v)))),
        el('label', {}, 'Mã giấy tờ', el('input', { name: 'code', value: d.code || '', maxlength: '40', placeholder: creating ? 'Để trống: tự sinh từ tên giấy' : '', class: 'upper' }),
          el('span', { class: 'hint' }, 'Chữ in hoa không dấu, số, gạch dưới. Đổi mã làm mất dấu tick thí sinh đã lưu trên máy – chỉ đổi khi cần.'))));
    } else if (kind === 'SCHEDULE' || kind === 'CONTACT') {
      fields.push(el('label', {}, kind === 'SCHEDULE' ? 'Nhóm đối tượng / hệ' : 'Nhóm liên hệ',
        el('input', { name: 'audience', value: d.audience === 'ALL' ? '' : d.audience, list: `groups-${kind}`, required: true, maxlength: '120', placeholder: kind === 'SCHEDULE' ? 'vd: CĐ, TC chính quy 2026–2027' : 'vd: Hotline tuyển sinh' }),
        el('datalist', { id: `groups-${kind}` }, groupsOf(kind).map((g) => el('option', { value: g })))));
    }
    if (isInfo) fields.push(el('p', { class: 'small muted' }, `Mã: ${d.code} – hiện khi thí sinh bấm cột tương ứng trên trang Ngành học và là tri thức của trợ lý.`));
    else {
      // Gắn mục với một ngành: hiện ở mục "Thông tin riêng của ngành" trên trang chi tiết ngành.
      fields.push(el('label', {}, 'Áp dụng cho ngành',
        el('select', { name: 'majorCode', required: Boolean(itemScope) },
          itemScope ? el('option', { value: '' }, '— Chọn ngành của khoa —') : el('option', { value: '' }, 'Mọi ngành (mục chung)'),
          itemMajors.map((m) => el('option', { value: m.code, selected: m.code === d.major_code }, itemScope ? m.name : `${m.name} – ${m.faculty}`))),
        el('span', { class: 'hint' }, itemScope ? `Cán bộ Khoa chỉ thêm mục cho ngành của Khoa ${itemScope}.` : 'Chọn một ngành nếu mục chỉ áp dụng cho ngành đó.')));
    }
    fields.push(
      el('label', {}, kind === 'SCHEDULE' ? 'Tên đợt' : 'Tiêu đề', el('input', { name: 'title', value: d.title || '', required: true, maxlength: '300', placeholder: kind === 'SCHEDULE' ? 'vd: Nhập học đợt 4' : '' })),
      el('label', {}, kind === 'SCHEDULE' ? 'Mô tả thời gian' : 'Nội dung', el('textarea', { name: 'detail', rows: isInfo ? '6' : '3', maxlength: '3000' }, d.detail || '')));
    if (kind === 'SCHEDULE') {
      fields.push(el('div', { class: 'form-grid' },
        el('label', {}, 'Từ ngày', el('input', { type: 'date', name: 'dateFrom', value: d.date_from ? String(d.date_from).slice(0, 10) : '' })),
        el('label', {}, 'Đến ngày', el('input', { type: 'date', name: 'dateTo', value: d.date_to ? String(d.date_to).slice(0, 10) : '' }))),
      el('p', { class: 'hint' }, 'Trạng thái "Đang diễn ra / Sắp tới / Đã qua" trên trang Lịch tuyển sinh tự tính theo ngày.'));
    }
    if (kind === 'DOC_CHECKLIST') {
      fields.push(el('div', { class: 'admin-form-grid-3' },
        el('label', {}, 'Loại bản', el('select', { name: 'copyType' }, el('option', { value: '' }, '—'), Object.entries(meta.copyTypes).map(([k, v]) => el('option', { value: k, selected: k === d.copy_type }, v)))),
        el('label', {}, 'Số lượng', el('input', { name: 'quantity', type: 'number', min: '1', max: '50', value: d.quantity ?? '' })),
        el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isMandatory', checked: d.is_mandatory !== false }), 'Bắt buộc')));
    }
    fields.push(el('div', { class: 'form-grid' },
      el('label', {}, 'Thứ tự hiển thị', el('input', { name: 'orderNo', type: 'number', min: '0', value: d.order_no ?? 0 })),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isActive', checked: d.is_active !== false }), 'Hiển thị cho thí sinh')));
    return el('form', { class: 'form panel mb-m', 'data-action': 'item-save', 'data-id': d.id || '', 'data-kind': kind },
      el('h3', {}, creating ? `Thêm mục: ${VIEWS.find((v) => v.id === kind)?.label || kind}` : `Sửa: ${d.title}`),
      fields,
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, creating ? 'Thêm' : 'Lưu'), el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'catalog-cancel' }, 'Hủy')));
  }

  function rowActions(i, { canDelete = true } = {}) {
    if (i.can_edit === false) return el('td', { class: 'tiny muted' }, 'Chỉ xem');
    return el('td', {}, el('div', { class: 'btn-row' },
      el('button', { class: 'btn btn--sm', 'data-action': 'item-edit', 'data-id': i.id }, 'Sửa'),
      canDelete ? el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'item-delete', 'data-id': i.id, 'data-title': i.title }, 'Xóa') : null));
  }
  const majorName = (code) => itemMajors.find((m) => m.code === code)?.name || code;
  const activeBadge = (i) => [
    i.major_code ? el('span', { class: 'badge badge--wait' }, `Ngành: ${majorName(i.major_code)}`) : null,
    i.is_active ? null : el('span', { class: 'badge' }, 'Đang ẩn')];

  function viewTable(view) {
    const list = view === 'INFO' ? items.filter((i) => i.kind === 'LEVEL_INFO' || i.kind === 'SUPPORT_INFO') : items.filter((i) => i.kind === view);
    if (view === 'DOC_CHECKLIST') {
      const aud = docAudience();
      const docs = docsOf(aud);
      const mandatoryN = docs.filter((i) => i.is_active && i.is_mandatory !== false).length;
      return [
        el('div', { class: 'subtabs', role: 'tablist', 'aria-label': 'Đối tượng hồ sơ' }, Object.entries(meta.audiences).map(([k, v]) => el('button', {
          class: `btn btn--sm ${k === aud ? 'btn--primary' : 'btn--ghost'}`, role: 'tab', 'aria-selected': String(k === aud), 'data-action': 'doc-audience', 'data-value': k,
        }, `${v} (${docsOf(k).length})`))),
        el('p', { class: 'small muted' }, `Thí sinh "${meta.audiences[aud]}" phải đánh dấu đủ ${mandatoryN} giấy Bắt buộc (đang hiển thị) mới được chọn ngày giờ đặt lịch. Bật/tắt luật này ở tab Lịch hẹn › Cài đặt ("Bắt buộc đủ giấy tờ"). `,
          el('a', { href: `/ho-so.html?audience=${aud}`, target: '_blank', rel: 'noopener' }, 'Xem trang Hồ sơ ↗')),
        admin.table(['Thứ tự', 'Giấy tờ', 'Loại bản', 'Bắt buộc', ''], docs.map((i, idx) => el('tr', {},
          el('td', { class: 'nowrap' }, canManageDocs ? el('div', { class: 'btn-row nowrap' },
            el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'doc-move', 'data-id': i.id, 'data-dir': '-1', disabled: idx === 0, 'aria-label': `Đưa "${i.title}" lên` }, '↑'),
            el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'doc-move', 'data-id': i.id, 'data-dir': '1', disabled: idx === docs.length - 1, 'aria-label': `Đưa "${i.title}" xuống` }, '↓'))
            : String(idx + 1)),
          el('td', {}, el('strong', {}, i.title), ' ', activeBadge(i), el('div', { class: 'doc-code' }, i.code || '(chưa có mã)'), el('div', { class: 'small muted' }, (i.detail || '').slice(0, 200))),
          el('td', { class: 'small' }, meta.copyTypes[i.copy_type] || '–', i.quantity ? ` × ${i.quantity}` : ''),
          el('td', {}, i.is_mandatory === false ? el('span', { class: 'badge' }, 'Nếu thuộc diện') : el('span', { class: 'badge badge--stop' }, 'Bắt buộc')),
          rowActions(i))), 'Chưa có giấy tờ cho đối tượng này')];
    }
    if (view === 'SCHEDULE') {
      return admin.table(['Nhóm', 'Đợt', 'Thời gian', 'Trạng thái', ''], list.map((i) => {
        const st = SCHEDULE_STATUS[scheduleStatus(i)];
        return el('tr', {},
          el('td', { class: 'small' }, i.audience),
          el('td', {}, el('strong', {}, i.title), ' ', activeBadge(i)),
          el('td', { class: 'small' }, i.detail, i.date_from || i.date_to ? el('div', { class: 'muted' }, `${hht.fmtDate(i.date_from)} → ${hht.fmtDate(i.date_to)}`) : null),
          el('td', {}, el('span', { class: `badge ${st[1]}` }, st[0])),
          rowActions(i));
      }), 'Chưa có đợt nào');
    }
    if (view === 'INFO') {
      return admin.table(['Loại', 'Mã', 'Tiêu đề', 'Nội dung', ''], list.map((i) => el('tr', {},
        el('td', { class: 'small' }, i.kind === 'LEVEL_INFO' ? 'Hệ đào tạo' : 'Hỗ trợ học phí'),
        el('td', { class: 'small' }, i.code),
        el('td', {}, el('strong', {}, i.title), ' ', activeBadge(i)),
        el('td', { class: 'small' }, i.detail.slice(0, 220)),
        rowActions(i, { canDelete: false }))), 'Chưa có nội dung');
    }
    return admin.table([view === 'CONTACT' ? 'Nhóm' : 'Bước', 'Tiêu đề', 'Nội dung', ''], list.map((i) => el('tr', {},
      el('td', { class: 'small' }, view === 'CONTACT' ? i.audience : String(i.order_no)),
      el('td', {}, el('strong', {}, i.title), ' ', activeBadge(i)),
      el('td', { class: 'small' }, i.detail.slice(0, 220)),
      rowActions(i))), 'Chưa có mục nào');
  }

  async function contactPanel() {
    if (!admin.can('CONTACT_CONFIG')) return null;
    const { configs } = await apiClient.get('/api/admin/catalog/contact-configs');
    return el('section', { class: 'panel settings mb-m' },
      el('h3', { class: 'mb-0' }, 'Thông tin liên hệ chung'),
      el('p', { class: 'hint' }, 'Hiện ở đầu trang, chân trang, trang Liên hệ và trong câu trả lời của trợ lý.'),
      el('form', { class: 'settings-form', 'data-action': 'contact-config-save' },
        configs.map((c) => admin.configField(c)),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu thông tin liên hệ'))));
  }

  admin.register({
    id: 'admission-info', title: 'Thông tin tuyển sinh', perm: 'ADMISSION_INFO', events: ['CATALOG_UPDATED'],
    async render(root) {
      meta = await hht.meta();
      const view0 = root.dataset.infoView || 'DOC_CHECKLIST';
      if (view0 === 'LEVELS') levelData = await apiClient.get('/api/admin/catalog/levels');
      const ir = await apiClient.get('/api/admin/catalog/admission-items');
      items = ir.items; itemMajors = ir.majors || []; itemScope = ir.scopeFaculty || null; canManageDocs = Boolean(ir.canManageDocs);
      const view = root.dataset.infoView || 'DOC_CHECKLIST';
      root.replaceChildren(
        itemScope ? el('p', { class: 'scope-note' }, 'Bạn đang quản lý thông tin tuyển sinh của ', el('strong', {}, `Khoa ${itemScope}`),
          '. Mục chung của Nhà trường chỉ xem; mục bạn thêm gắn với ngành của khoa và hiện trên trang chi tiết ngành. Chỉ tiêu, thời gian học, học phí, phương thức theo hệ sửa ở tab "Ngành học".') : null,
        el('div', { class: 'subtabs', role: 'tablist' }, VIEWS.map((v) => el('button', {
          class: `btn btn--sm ${v.id === view ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(v.id === view), 'data-action': 'info-view', 'data-value': v.id,
        }, v.id === 'LEVELS' ? v.label : `${v.label} (${v.id === 'INFO' ? items.filter((i) => i.kind === 'LEVEL_INFO' || i.kind === 'SUPPORT_INFO').length : items.filter((i) => i.kind === v.id).length})`))),
        view === 'LEVELS' ? levelsView() : [
          view === 'CONTACT' && admin.can('CONTACT_CARD_MANAGE') ? el('p', { class: 'scope-note' }, 'Ảnh, số gọi/Zalo của các cô/thầy tư vấn quản lý ở tab ',
            el('button', { type: 'button', class: 'linklike', 'data-action': 'tab', 'data-tab': 'contact-cards' }, 'Đội ngũ tư vấn'), '. Gắn tài khoản để các cô/thầy tự cập nhật thẻ của mình.') : null,
          view === 'CONTACT' ? await contactPanel() : null,
          view === 'CONTACT' ? el('div', { class: 'note small mb-m' }, 'Trang Liên hệ tự trình bày theo tên nhóm: "Địa chỉ…" (thẻ cơ sở + chỉ đường), "Nơi nộp hồ sơ", "Hotline tuyển sinh" (thẻ cán bộ: Gọi/Zalo), "Hotline…", "Điện thoại bàn", "Email", "Website / MXH". Nhiều số/email trong một mục ngăn cách bằng dấu chấm phẩy (;). ',
            el('a', { href: '/lien-he.html', target: '_blank', rel: 'noopener' }, 'Xem trang Liên hệ ↗')) : null,
          view === 'DOC_CHECKLIST' && !canManageDocs ? el('p', { class: 'scope-note' }, 'Danh mục giấy tờ cần chuẩn bị do Phòng Tuyển sinh và Quản trị hệ thống cập nhật; bạn chỉ xem.') : null,
          view === 'INFO' || (view === 'DOC_CHECKLIST' && !canManageDocs) ? null : el('div', { class: 'toolbar' }, el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'item-new', 'data-kind': view },
            view === 'SCHEDULE' ? 'Thêm đợt nhận hồ sơ' : view === 'DOC_CHECKLIST' ? 'Thêm giấy tờ' : view === 'CONTACT' ? 'Thêm liên hệ' : 'Thêm bước')),
          el('div', { id: 'catalog-editor' }),
          viewTable(view)]);
    },
  });

  function itemBody(f) {
    const fd = new FormData(f);
    const body = { title: fd.get('title'), detail: fd.get('detail') ?? '', isActive: fd.get('isActive') === 'on', orderNo: Number(fd.get('orderNo') || 0) };
    if (f.elements.audience) body.audience = fd.get('audience');
    if (f.elements.code) body.code = fd.get('code') || undefined;
    if (f.elements.isMandatory) body.isMandatory = fd.get('isMandatory') === 'on';
    if (f.elements.copyType) body.copyType = fd.get('copyType') || undefined;
    if (f.elements.quantity && fd.get('quantity')) body.quantity = Number(fd.get('quantity'));
    if (f.elements.dateFrom) { body.dateFrom = fd.get('dateFrom'); body.dateTo = fd.get('dateTo'); }
    if (f.elements.majorCode) body.majorCode = fd.get('majorCode') || '';
    return body;
  }

  const editorBox = () => $('#catalog-editor');
  const showEditor = (node) => { editorBox().replaceChildren(node); editorBox().scrollIntoView({ behavior: 'smooth', block: 'start' }); $('input:not([disabled]), textarea', node)?.focus(); };

  actionDelegate.register({
    // Ngành
    'major-filter'(f) { const r = $('#tab'); r.dataset.majorFaculty = f.faculty?.value || ''; r.dataset.majorQ = f.q.value; admin.reload(); },
    'major-new': () => showEditor(majorEditor()),
    'major-edit': (b) => showEditor(majorEditor(majors.find((x) => x.code === b.dataset.code))),
    async 'major-save'(f) {
      let body;
      try { body = majorBody(f); } catch (e) { toast(e.message, 'error'); return; }
      try {
        if (f.dataset.code) await apiClient.put(`/api/admin/catalog/majors/${encodeURIComponent(f.dataset.code)}`, body);
        else await apiClient.post('/api/admin/catalog/majors', body);
        toast(f.dataset.code ? 'Đã lưu ngành' : 'Đã thêm ngành', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    'quota-fill'(b) {
      const f = b.closest('form');
      const total = programsFromForm(f).reduce((n, p) => n + (p.quotaCs1 || 0) + (p.quotaCs2 || 0) + (p.quotaCs3 || 0), 0);
      if (!total) { toast('Chưa nhập chỉ tiêu ở bảng theo hệ', 'info'); return; }
      f.quotaOn.checked = true; f.quotaLimit.value = String(total); f.dispatchEvent(new Event('input'));
    },
    async 'major-delete'(b) {
      const name = b.dataset.name;
      if (!(await confirmDialog(`Xóa ngành "${name}"? Bảng thông tin theo hệ, kinh phí riêng của ngành sẽ bị xóa; mục hồ sơ/lịch gắn ngành chuyển thành mục chung. Nếu chỉ muốn tạm ẩn, hãy bấm Sửa và bỏ chọn "Hiển thị trên trang Ngành học".`, { okText: 'Xóa ngành', danger: true }))) return;
      const del = (force) => apiClient.del(`/api/admin/catalog/majors/${encodeURIComponent(b.dataset.code)}${force ? '?force=1' : ''}`);
      try { await del(false); } catch (e) {
        if (e.code !== 'MAJOR_HAS_APPOINTMENTS') { toast(e.message, 'error'); return; }
        if (!(await confirmDialog(e.message, { okText: 'Vẫn xóa', danger: true }))) return;
        try { await del(true); } catch (e2) { toast(e2.message, 'error'); return; }
      }
      toast(`Đã xóa ngành ${name}`, 'ok');
      editorBox()?.replaceChildren();
      admin.reload();
    },
    'goto-levels'() { $('#tab').dataset.infoView = 'LEVELS'; admin.show('admission-info'); },
    // Thông tin tuyển sinh
    'info-view': (b) => { $('#tab').dataset.infoView = b.dataset.value; admin.reload(); },
    'doc-audience': (b) => { $('#tab').dataset.docAudience = b.dataset.value; admin.reload(); },
    async 'doc-move'(b) {
      // Đổi chỗ với giấy liền kề; đánh lại số thứ tự 1..n cho cả đối tượng để không còn hai giấy trùng thứ tự.
      const cur = items.find((x) => String(x.id) === b.dataset.id);
      const docs = docsOf(cur.audience);
      const idx = docs.indexOf(cur); const to = idx + Number(b.dataset.dir);
      if (to < 0 || to >= docs.length) return;
      [docs[idx], docs[to]] = [docs[to], docs[idx]];
      b.disabled = true;
      try {
        for (const [n, x] of docs.entries()) if ((x.order_no || 0) !== n + 1) await apiClient.put(`/api/admin/catalog/admission-items/${x.id}`, { orderNo: n + 1 });
        admin.reload();
      } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    },
    'item-new': (b) => showEditor(itemEditor(b.dataset.kind)),
    'item-edit'(b) { const i = items.find((x) => String(x.id) === b.dataset.id); showEditor(itemEditor(i.kind, i)); },
    async 'item-save'(f) {
      const body = itemBody(f);
      try {
        if (f.dataset.id) await apiClient.put(`/api/admin/catalog/admission-items/${f.dataset.id}`, body);
        else await apiClient.post('/api/admin/catalog/admission-items', { ...body, kind: f.dataset.kind });
        if (f.dataset.kind === 'DOC_CHECKLIST' && body.audience) $('#tab').dataset.docAudience = body.audience;
        toast('Đã lưu – trang công khai và trợ lý cập nhật ngay', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'item-delete'(b) {
      if (!(await confirmDialog(`Xóa "${b.dataset.title}"? Nếu chỉ muốn tạm ẩn, hãy bấm Sửa và bỏ chọn "Hiển thị cho thí sinh".`, { okText: 'Xóa', danger: true }))) return;
      try { await apiClient.del(`/api/admin/catalog/admission-items/${b.dataset.id}`); toast('Đã xóa', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'contact-config-save'(form) {
      const changed = $$('[data-config]', form).filter((i) => (i.type === 'checkbox' ? String(i.checked) : i.value.trim()) !== i.dataset.initial);
      if (!changed.length) { toast('Chưa có thay đổi nào', 'info'); return; }
      for (const inp of changed) {
        try {
          const r = await apiClient.put(`/api/admin/catalog/contact-configs/${inp.dataset.config}`, { value: inp.type === 'checkbox' ? String(inp.checked) : inp.value.trim() });
          inp.dataset.initial = r.config.value;
        } catch (e) { inp.focus(); toast(e.message, 'error'); return; }
      }
      toast(`Đã lưu ${changed.length} thay đổi`, 'ok');
    },
    'catalog-cancel': () => editorBox()?.replaceChildren(),
    async 'media-cover'() {
      const [file] = await admin.pickFiles();
      if (!file) return;
      try { toast('Đang tải ảnh…'); const r = await admin.uploadImage(file, { purpose: 'MAJOR' }); media.cover = { id: r.id, url: r.url }; $('#major-media').render(); toast('Đã tải ảnh – bấm Lưu để áp dụng', 'ok'); } catch (e) { toast(e.message, 'error'); }
    },
    'media-cover-remove'() { media.cover = null; $('#major-media').render(); },
    async 'media-add'() {
      const files = await admin.pickFiles({ multiple: true });
      const keep = () => $$('[data-gallery-caption]').forEach((i) => { media.gallery[Number(i.dataset.galleryCaption)].caption = i.value; });
      keep();
      for (const file of files.slice(0, 24 - media.gallery.length)) {
        try { toast(`Đang tải ${file.name}…`); const r = await admin.uploadImage(file, { purpose: 'MAJOR' }); media.gallery.push({ id: r.id, url: r.url, caption: '' }); $('#major-media').render(); } catch (e) { toast(e.message, 'error'); }
      }
      if (files.length) toast('Đã thêm ảnh – nhập chú thích rồi bấm Lưu', 'ok');
    },
    'media-remove'(b) { $$('[data-gallery-caption]').forEach((i) => { media.gallery[Number(i.dataset.galleryCaption)].caption = i.value; }); media.gallery.splice(Number(b.dataset.index), 1); $('#major-media').render(); },
    'media-left'(b) {
      $$('[data-gallery-caption]').forEach((i) => { media.gallery[Number(i.dataset.galleryCaption)].caption = i.value; });
      const i = Number(b.dataset.index); [media.gallery[i - 1], media.gallery[i]] = [media.gallery[i], media.gallery[i - 1]]; $('#major-media').render();
    },
    'level-new': () => showEditor(levelEditor()),
    'level-edit': (b) => showEditor(levelEditor(levelData.levels.find((l) => l.code === b.dataset.code))),
    async 'level-save'(f) {
      const fd = new FormData(f);
      const body = { abbr: fd.get('abbr'), shortName: fd.get('shortName'), name: fd.get('name'), description: fd.get('description') || '',
        educationLevels: fd.getAll('educationLevels'), nextLevels: fd.getAll('nextLevels'), isActive: fd.get('isActive') === 'on', orderNo: fd.get('orderNo') === '' ? undefined : Number(fd.get('orderNo')) };
      if (!f.dataset.code && fd.get('code')) body.code = String(fd.get('code')).toUpperCase();
      try {
        if (f.dataset.code) await apiClient.put(`/api/admin/catalog/levels/${f.dataset.code}`, body);
        else await apiClient.post('/api/admin/catalog/levels', body);
        hht.resetMeta?.();
        toast(f.dataset.code ? 'Đã lưu hệ tuyển sinh' : 'Đã thêm hệ – có thể tích hệ này cho từng ngành ở tab Ngành học', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'level-delete'(b) {
      if (!(await confirmDialog(`Xóa hệ "${b.dataset.name}"? Chỉ xóa được khi không còn ngành nào tuyển hệ này.`, { okText: 'Xóa hệ', danger: true }))) return;
      try { await apiClient.del(`/api/admin/catalog/levels/${b.dataset.code}`); hht.resetMeta?.(); toast('Đã xóa hệ', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
