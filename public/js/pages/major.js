(function () {
  'use strict';
  const { money, params, fmtDate } = hht;
  let code = params().get('code');

  /** Cột theo danh mục hệ tuyển sinh (thứ tự Phòng Tuyển sinh đặt); bản dưới đây dùng khi chưa tải được danh mục. */
  let LEVELS = [
    ['HE_9_PLUS', 'Hệ 9+', 'THPT – Cao đẳng'],
    ['SO_CAP', 'SC', 'Sơ cấp'],
    ['TRUNG_CAP', 'TC', 'Trung cấp'],
    ['CAO_DANG', 'CĐ', 'Cao đẳng'],
  ];
  const CAMPUSES = [['quota_cs1', 'Cơ sở 1'], ['quota_cs2', 'Cơ sở 2'], ['quota_cs3', 'Cơ sở 3']];
  const ITEM_KIND = { DOC_CHECKLIST: 'Hồ sơ cần nộp', SCHEDULE: 'Đợt nhận hồ sơ', ONLINE_GUIDE_STEP: 'Hướng dẫn đăng ký', CONTACT: 'Liên hệ' };
  const dash = () => el('span', { class: 'dash', 'aria-label': 'Chưa có thông tin' }, '–');

  function tuitionText(p) {
    const lo = p.tuition_min ?? p.tuition_max;
    const hi = p.tuition_max ?? p.tuition_min;
    const range = lo ? `${money(lo)}${hi && hi !== lo ? ` – ${money(hi)}` : ''}/tháng` : null;
    if (!range && !p.tuition_note) return null;
    return [range ? el('strong', {}, range) : null, p.tuition_note ? el('div', { class: 'small muted' }, p.tuition_note) : null];
  }

  /**
   * Bảng thông tin tuyển sinh: cột = hệ (9+, SC, TC, CĐ); hàng = Chỉ tiêu (Cơ sở 1/2/3, tổng),
   * Thời gian học, Học phí, Phương thức. Trên điện thoại mỗi hệ thành một thẻ (CSS).
   */
  function programTable(m) {
    const byLevel = Object.fromEntries((m.programs || []).map((p) => [p.level, p]));
    const cols = LEVELS.filter(([k]) => byLevel[k]);
    if (!cols.length) return el('p', { class: 'muted' }, 'Trường chưa công bố hệ tuyển sinh cho ngành này năm nay.');
    const hasCampus = (key) => cols.some(([k]) => byLevel[k][key]);
    const campuses = CAMPUSES.filter(([key]) => hasCampus(key));
    const cell = (k, content, label) => el('td', { 'data-label': label }, content ?? dash());
    const groupRow = (title) => el('tr', { class: 'pt-group' }, el('th', { scope: 'rowgroup', colspan: String(cols.length + 1) }, title));
    const row = (label, fn, cls = '') => el('tr', { class: cls }, el('th', { scope: 'row' }, label), cols.map(([k]) => cell(k, fn(byLevel[k]), label)));

    const total = (p) => {
      const n = CAMPUSES.reduce((s, [key]) => s + (p[key] || 0), 0);
      return n ? el('strong', {}, n.toLocaleString('vi-VN')) : null;
    };
    const body = [
      groupRow('Chỉ tiêu'),
      ...(campuses.length
        ? [...campuses.map(([key, label]) => row(label, (p) => (p[key] ? p[key].toLocaleString('vi-VN') : null))),
          campuses.length > 1 ? row('Tổng', total, 'pt-total') : null]
        : [row('Theo cơ sở', () => el('span', { class: 'small muted' }, 'Chưa công bố'))]),
      groupRow('Thời gian học'),
      row('Thời gian', (p) => p.duration),
      groupRow('Học phí'),
      row('Học phí', tuitionText),
      groupRow('Phương thức xét tuyển'),
      row('Phương thức', (p) => p.methods),
    ];
    if (cols.some(([k]) => byLevel[k].note)) body.push(groupRow('Ghi chú'), row('Ghi chú', (p) => (p.note ? el('span', { class: 'small' }, p.note) : null)));

    return el('div', { class: 'pt-wrap' }, el('table', { class: 'program-table' },
      el('caption', { class: 'visually-hidden' }, `Thông tin tuyển sinh ngành ${m.name} theo hệ đào tạo`),
      el('thead', {}, el('tr', {},
        el('th', { scope: 'col', class: 'pt-corner' }, 'Hệ tuyển sinh'),
        cols.map(([, short, long]) => el('th', { scope: 'col' }, el('span', { class: 'pt-level' }, short), el('span', { class: 'pt-level-long' }, long))))),
      el('tbody', {}, body.filter(Boolean))));
  }

  /** Điện thoại: mỗi hệ một thẻ (bảng 4 cột quá chật trên màn hẹp). */
  function programCards(m) {
    const byLevel = Object.fromEntries((m.programs || []).map((p) => [p.level, p]));
    const cols = LEVELS.filter(([k]) => byLevel[k]);
    if (!cols.length) return null;
    return el('div', { class: 'program-cards' }, cols.map(([k, short, long]) => {
      const p = byLevel[k];
      const quota = CAMPUSES.filter(([key]) => p[key]).map(([key, label]) => `${label}: ${p[key].toLocaleString('vi-VN')}`);
      const dl = el('dl', { class: 'spec' });
      const add = (label, v) => dl.append(el('dt', {}, label), el('dd', {}, v ?? dash()));
      add('Chỉ tiêu', quota.length ? quota.join(' · ') : null);
      add('Thời gian học', p.duration);
      add('Học phí', tuitionText(p));
      add('Phương thức', p.methods);
      if (p.note) add('Ghi chú', p.note);
      return el('section', { class: 'program-card' }, el('h3', {}, short, el('span', { class: 'pt-level-long' }, long)), dl);
    }));
  }

  /** Mục riêng của ngành do Phòng Tuyển sinh / Khoa thêm (hồ sơ, đợt, hướng dẫn, liên hệ). */
  function majorItems(m) {
    if (!m.items?.length) return null;
    const groups = Object.keys(ITEM_KIND).map((k) => [k, m.items.filter((i) => i.kind === k)]).filter(([, list]) => list.length);
    return el('div', { class: 'panel' }, el('h2', {}, 'Thông tin riêng của ngành'),
      groups.map(([k, list]) => [el('h3', {}, ITEM_KIND[k]), el('ul', { class: 'major-items' }, list.map((i) => el('li', {},
        el('strong', {}, i.title),
        i.detail ? el('div', { class: 'small' }, i.detail) : null,
        i.date_from || i.date_to ? el('div', { class: 'small muted' }, `${fmtDate(i.date_from)} → ${fmtDate(i.date_to)}`) : null)))]));
  }

  const TRAINING = { FULLTIME: 'Chính quy tập trung', WORK_STUDY: 'Vừa học vừa làm', SHORT_COURSE: 'Ngắn hạn, chứng chỉ nghề' };
  const mil = (n) => `${(n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} triệu`;
  const salaryText = (m) => (m.salary_max ? `${m.salary_min ? `${mil(m.salary_min)} – ` : 'đến '}${mil(m.salary_max)}/tháng` : null);
  const list = (items, cls = '') => (items?.length ? el('ul', { class: cls }, items.map((x) => el('li', {}, x))) : null);

  /** Tab "Tuyển sinh": mỗi hệ một tab nhỏ (bấm SC / TC / CĐ / 9+ để xem) thay cho bảng dài phải lướt. */
  function levelTabs(m) {
    const byLevel = Object.fromEntries((m.programs || []).map((p) => [p.level, p]));
    const cols = LEVELS.filter(([k]) => byLevel[k]);
    if (!cols.length) return el('p', { class: 'muted' }, 'Trường chưa công bố hệ tuyển sinh cho ngành này năm nay.');
    return hht.tabsView(cols.map(([k, short, long]) => ({
      id: `he-${k}`, label: short,
      render: () => {
        const p = byLevel[k];
        const quota = CAMPUSES.filter(([key]) => p[key]).map(([key, label]) => [label, p[key]]);
        const total = quota.reduce((a, [, n]) => a + n, 0);
        const dl = el('dl', { class: 'spec spec--wide' });
        const add = (label, v) => dl.append(el('dt', {}, label), el('dd', {}, v ?? dash()));
        add('Hệ đào tạo', long);
        add('Chỉ tiêu', quota.length ? [quota.map(([l, n]) => `${l}: ${n.toLocaleString('vi-VN')}`).join(' · '), quota.length > 1 ? el('strong', {}, ` (tổng ${total.toLocaleString('vi-VN')})`) : null] : el('span', { class: 'muted' }, 'Chưa công bố'));
        add('Thời gian học', p.duration);
        add('Học phí', tuitionText(p));
        add('Phương thức xét tuyển', p.methods);
        if (p.study_content) add('Học gì ở hệ này', el('span', { class: 'pre-line' }, p.study_content));
        if (p.note) add('Ghi chú', p.note);
        return el('div', { class: 'level-pane' }, dl,
          el('div', { class: 'btn-row mt-s' },
            el('a', { class: 'btn btn--sm', href: `/dat-lich.html?major=${encodeURIComponent(m.code)}` }, `Đặt lịch nộp hồ sơ ${short}`),
            el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'ask', 'data-question': `Ngành ${m.name} hệ ${long} học bao lâu, học phí bao nhiêu, xét tuyển thế nào?`, 'data-major': m.code }, 'Hỏi trợ lý về hệ này')));
      },
    })), { hash: false, cls: 'tabs--pill' });
  }

  function gallery(m) {
    const items = [...(m.cover_url ? [{ url: m.cover_url, caption: 'Ảnh đại diện ngành' }] : []), ...(m.gallery || []).filter((g) => g.url !== m.cover_url)];
    return el('div', { class: 'gallery' }, items.map((g, i) => el('button', { type: 'button', class: 'gallery-item', 'data-action': 'gallery-open', 'data-index': String(i) },
      el('img', { src: g.url, alt: g.caption || `Ảnh ngành ${m.name}`, loading: 'lazy', decoding: 'async' }), g.caption ? el('span', {}, g.caption) : null)));
  }
  let galleryItems = [];

  async function load() {
    if (!code) { location.href = '/nganh.html'; return; }
    const { major: m } = await apiClient.get(`/api/handbook/majors/${encodeURIComponent(code)}`);
    document.title = `${m.name} – Tuyển sinh HHT`;
    $('#major-name').textContent = m.name;
    const metaAll = await hht.meta().catch(() => ({}));
    const cfg = metaAll.config || {};
    // Hồ sơ khoa (nếu Phòng Tuyển sinh/Khoa đã điền): tab "Về khoa", thẻ liên hệ khoa, liên kết sang trang khoa trong web tuyển sinh.
    const fac = await apiClient.get(`/api/handbook/faculties/${encodeURIComponent(m.faculty)}`).then((r) => r.faculty).catch(() => null);
    const facOk = Boolean(fac?.hasContent);
    $('#major-faculty').replaceChildren(facOk ? el('a', { class: 'faculty-link', href: `/khoa.html?ten=${encodeURIComponent(m.faculty)}` }, `Khoa ${m.faculty}`)
      : hht.facultyLink(m.faculty, cfg, { label: `Khoa ${m.faculty}` }), m.occupation_code ? ` · Mã nghề ${m.occupation_code}` : '');
    if (metaAll.levelList?.length) LEVELS = metaAll.levelList.map((l) => [l.code, l.abbr, l.shortName === l.abbr ? l.name : l.shortName]);
    $('#major-head').classList.toggle('page-head--cover', Boolean(m.cover_url));
    if (m.cover_url) $('#major-head').style.setProperty('--cover', `url("${m.cover_url}")`); else $('#major-head').style.removeProperty('--cover');

    // Thông tin nhanh ngay dưới tên ngành: hệ, học phí, thu nhập, tuyển dụng ngay
    const lv = LEVELS.filter(([k]) => m.levels.includes(k)).map(([, s]) => s);
    const lo = m.tuition_per_month_min; const hi = m.tuition_per_month_max;
    $('#major-quick').replaceChildren(
      lv.length ? el('span', { class: 'quick-chip' }, el('small', {}, 'Hệ tuyển'), el('strong', {}, lv.join(' · '))) : null,
      lo ? el('span', { class: 'quick-chip' }, el('small', {}, 'Học phí'), el('strong', {}, `${money(lo)}${hi && hi !== lo ? ` – ${money(hi)}` : ''}/tháng`)) : null,
      salaryText(m) ? el('span', { class: 'quick-chip' }, el('small', {}, 'Thu nhập khởi điểm'), el('strong', {}, salaryText(m))) : null,
      m.job_placement ? el('span', { class: 'quick-chip quick-chip--go' }, el('small', {}, 'Việc làm'), el('strong', {}, 'Tuyển dụng ngay')) : null);

    const support = el('dl', { class: 'spec mt-m' });
    const srow = (k, v) => v && support.append(el('dt', {}, k), el('dd', {}, v));
    if (m.support_mode === 'CUSTOM') srow('Cách hỗ trợ', m.support_custom || 'Hỏi Trung tâm Tuyển sinh');
    else { srow('Nhà nước hỗ trợ', m.state_support); srow('Doanh nghiệp hỗ trợ', m.enterprise_support); }
    // Hỗ trợ chỉ áp dụng cho một số hệ (vd. CĐ được giảm, Liên thông không).
    const supportOnly = (m.support_levels || []).filter((l) => m.levels.includes(l));
    const hasSupport = Boolean(m.state_support || m.enterprise_support || m.support_mode === 'CUSTOM');
    const supported = (lv) => hasSupport && (!supportOnly.length || supportOnly.includes(lv));
    const lvName = (lv) => (LEVELS.find(([k]) => k === lv) || [lv, lv])[1];
    if (hasSupport && supportOnly.length) srow('Áp dụng cho hệ', `${supportOnly.map(lvName).join(', ')} (các hệ khác không được hỗ trợ)`);
    const q = m.quota_status;
    const quotaNote = q?.status === 'FULL' ? el('div', { class: 'full-box mb-m' }, el('strong', {}, 'Ngành đã đủ chỉ tiêu nhận hồ sơ. '), 'Bạn có thể chọn ngành cùng khoa hoặc gọi hotline để được tư vấn.')
      : q?.status === 'WARN' ? el('div', { class: 'warn-box mb-m' }, el('strong', {}, `Chỉ còn ${q.remaining} suất`), ' nhận hồ sơ ngành này. Hãy đặt lịch nộp hồ sơ sớm.') : null;

    const hasGallery = Boolean(m.cover_url || m.gallery?.length);
    galleryItems = [...(m.cover_url ? [{ url: m.cover_url, caption: 'Ảnh đại diện ngành' }] : []), ...(m.gallery || []).filter((g) => g.url !== m.cover_url)];
    const hasProgram = Boolean(m.curriculum?.length || m.skills?.length || m.facilities);
    const tabs = [
      { id: 'tong-quan', label: 'Tổng quan', render: () => el('div', {},
        m.cover_url ? el('figure', { class: 'major-cover' }, el('img', { src: m.cover_url, alt: `Ảnh ngành ${m.name}` })) : null,
        el('h2', {}, 'Giới thiệu'), el('p', { class: 'pre-line' }, m.description || 'Đang cập nhật.'),
        m.highlights?.length ? [el('h3', {}, 'Điểm nổi bật'), list(m.highlights, 'check-list')] : null,
        m.career_paths?.length ? [el('h3', {}, 'Cơ hội việc làm'), list(m.career_paths)] : null,
        salaryText(m) || m.job_placement ? el('div', { class: 'job-box' },
          salaryText(m) ? el('p', { class: 'mb-0' }, 'Thu nhập khởi điểm tham khảo: ', el('strong', {}, salaryText(m))) : null,
          m.job_placement ? el('p', { class: 'mb-0' }, el('strong', {}, '✓ Doanh nghiệp tuyển dụng ngay sau tốt nghiệp'), m.placement_note ? ` – ${m.placement_note}` : '') : null) : null,
        m.profile_is_sample ? el('p', { class: 'small muted' }, hht.content('major.sample_note', 'Mô tả và hướng nghề nghiệp mang tính tham khảo, đang được cán bộ tư vấn hoàn thiện.')) : null) },
      { id: 'tuyen-sinh', label: 'Tuyển sinh', count: m.programs?.length || null, render: () => el('div', {}, quotaNote, levelTabs(m),
        (m.programs || []).length > 1 ? el('details', { class: 'mt-m compare' }, el('summary', {}, 'So sánh tất cả các hệ trong một bảng'), programTable(m), programCards(m)) : null,
        !m.listed_in_latest_table ? el('p', { class: 'note note--stop small mt-m' }, 'Ngành không có trong bảng ngành mới nhất (có thể đã hết chỉ tiêu đợt trước). Hãy gọi hotline để biết còn tuyển hay không.') : null) },
      { id: 'hoc-phi', label: 'Học phí & hỗ trợ', render: () => el('div', {},
        el('h2', {}, 'Học phí theo hệ'),
        el('ul', { class: 'fee-levels' }, (m.programs || []).filter((p) => tuitionText(p)).map((p) => el('li', {}, el('span', {}, lvName(p.level)),
          el('span', {}, tuitionText(p), hasSupport ? el('small', { class: supported(p.level) ? 'fee-tag fee-tag--go' : 'fee-tag' }, supported(p.level) ? 'Được hỗ trợ học phí' : 'Không áp dụng hỗ trợ') : null)))),
        support.childElementCount ? [el('h3', { class: 'mt-m' }, 'Hỗ trợ học phí'), support] : null,
        (m.state_support || m.enterprise_support) && m.support_needs_verify ? el('p', { class: 'note small mt-m' }, 'Mức hỗ trợ học phí của ngành này cần xác nhận với Trung tâm Tuyển sinh.') : null,
        m.fees?.items?.length ? el('div', { class: 'mt-m' }, hht.feeBox(m.fees, { title: 'Kinh phí nhập học' })) : null) },
      hasProgram ? { id: 'chuong-trinh', label: 'Chương trình học', render: () => el('div', {},
        m.curriculum?.length ? [el('h2', {}, 'Chương trình học'), el('ol', { class: 'curriculum' }, m.curriculum.map((c) => {
          const i = c.indexOf(':');
          return el('li', {}, i > 0 && i < 60 ? [el('strong', {}, c.slice(0, i + 1)), c.slice(i + 1)] : c);
        }))] : null,
        m.skills?.length ? [el('h3', {}, 'Kỹ năng đạt được'), list(m.skills, 'check-list')] : null,
        m.training_forms?.length ? [el('h3', {}, 'Hình thức đào tạo'), el('p', {}, m.training_forms.map((t) => TRAINING[t] || t).join(' · '))] : null,
        m.facilities ? [el('h3', {}, 'Cơ sở vật chất, môi trường học'), el('p', { class: 'pre-line' }, m.facilities)] : null) } : null,
      { id: 'lo-trinh', label: 'Lộ trình', render: () => {
        const host = el('div', { class: 'roadmap-host' }, el('p', { class: 'muted' }, 'Đang vẽ lộ trình…'));
        const sel = el('select', { 'aria-label': 'Trình độ hiện tại' }, Object.entries(hhtRoadmap.EDU).map(([k, v]) => el('option', { value: k }, v)));
        let data = null;
        const draw = () => hhtRoadmap.render(host, data, sel.value);
        sel.addEventListener('change', draw);
        apiClient.get(`/api/handbook/roadmap?major=${encodeURIComponent(m.code)}`).then((d) => {
          data = d;
          const first = Object.keys(hhtRoadmap.EDU).find((e) => d.levels.some((l) => m.levels.includes(l.code) && l.educationLevels.includes(e)));
          if (first) sel.value = first;
          draw();
        }).catch((e) => host.replaceChildren(el('p', { class: 'note' }, e.message)));
        const png = el('button', { type: 'button', class: 'btn btn--sm mt-s no-print' }, '⬇ Lưu sơ đồ thành ảnh');
        png.addEventListener('click', () => hhtRoadmap.toPng(host, { subtitle: `${hhtRoadmap.EDU[sel.value]} · Ngành ${m.name}` }).then(() => toast('Đã lưu ảnh sơ đồ', 'ok')).catch((e) => toast(e.message, 'error')));
        return el('div', {}, el('label', { class: 'inline-label' }, 'Em đang ở trình độ: ', sel), host, png,
          el('p', { class: 'small mt-s' }, el('a', { href: `/lo-trinh.html?major=${encodeURIComponent(m.code)}` }, 'Mở trang Lộ trình học tập đầy đủ →')));
      } },
      facOk ? { id: 've-khoa', label: 'Về khoa', render: () => hht.facultyView(fac, { current: m.code }) } : null,
      hasGallery ? { id: 'hinh-anh', label: 'Hình ảnh', count: galleryItems.length, render: () => gallery(m) } : null,
      m.items?.length ? { id: 'ho-so', label: 'Hồ sơ & lịch', render: () => majorItems(m) } : null,
    ].filter(Boolean);

    const main = el('div', { class: 'panel panel--tabs' }, hht.tabsView(tabs, { cls: 'tabs--major' }));
    const side = el('div', { class: 'side-sticky' },
      el('div', { class: 'panel' }, el('h3', {}, hht.content('major.ask.title', 'Bạn còn thắc mắc?')),
        el('p', { class: 'small' }, hht.content('major.ask.text', 'Hỏi thêm về học phí, thời gian học, cơ hội việc làm của ngành này.')),
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn btn--tag', 'data-action': 'ask', 'data-question': `Ngành ${m.name} học những gì, ra trường làm gì?`, 'data-major': m.code }, 'Hỏi thêm về ngành này'),
          el('a', { class: 'btn', href: `/lien-he.html?major=${encodeURIComponent(m.code)}#tu-van` }, 'Tư vấn với cán bộ'),
          el('a', { class: 'btn', href: `/ho-so.html?major=${encodeURIComponent(m.code)}` }, 'Xem hồ sơ cần nộp'),
          hht.compare.button(m.code, m.name, { small: false }), hht.saved.button(m.code, m.name, { small: false }),
          q?.status === 'FULL' ? null : el('a', { class: 'btn btn--tag', href: `/dang-ky-xet-tuyen.html?major=${encodeURIComponent(m.code)}` }, 'Đăng ký xét tuyển'),
          q?.status === 'FULL' ? null : el('a', { class: 'btn btn--primary', href: `/dat-lich.html?major=${encodeURIComponent(m.code)}` }, 'Đặt lịch nộp hồ sơ'))),
      facOk ? hht.facultyContact(fac) : null,
      m.related?.length ? el('div', { class: 'panel' }, el('h3', {}, 'Cùng khoa'),
        el('ul', {}, m.related.map((r) => el('li', {}, el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(r.code)}` }, r.name))))) : null);
    $('#major-detail').replaceChildren(main, side);
  }

  actionDelegate.register({
    'gallery-open'(b) {
      let i = Number(b.dataset.index);
      const img = el('img', { alt: '' }); const cap = el('p', { class: 'small mb-0' });
      const show = () => { const g = galleryItems[i]; img.src = g.url; img.alt = g.caption || ''; cap.textContent = `${g.caption || ''} (${i + 1}/${galleryItems.length})`; };
      const dlg = el('dialog', { class: 'lightbox' }, img, cap, el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { i = (i - 1 + galleryItems.length) % galleryItems.length; show(); } }, '‹ Trước'),
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { i = (i + 1) % galleryItems.length; show(); } }, 'Sau ›'),
        el('button', { class: 'btn btn--sm btn--primary', type: 'button', onclick: () => dlg.close() }, 'Đóng')));
      dlg.addEventListener('close', () => dlg.remove());
      document.body.append(dlg); show(); dlg.showModal();
    },
  });

  load().catch((e) => { $('#major-name').textContent = 'Không tìm thấy ngành'; toast(e.message, 'error'); });

  /**
   * Bấm sang ngành khác ngay trong trang (tab "Về khoa" › Nghề đào tạo, "Cùng khoa"): đổi nội dung tại chỗ,
   * không tải lại trang, mở tab Tổng quan của ngành mới và cuộn lên đầu. Nút Quay lại của trình duyệt vẫn dùng được.
   */
  async function switchTo(next, { push = true } = {}) {
    if (!next) return;
    const detail = $('#major-detail');
    detail.classList.add('is-loading');
    if (push) history.pushState({ code: next }, '', `/nganh-chi-tiet.html?code=${encodeURIComponent(next)}#tong-quan`);
    code = next;
    try {
      await load();
      $('#major-head').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) { toast(e.message, 'error'); } finally { detail.classList.remove('is-loading'); }
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('#major-detail a[href^="/nganh-chi-tiet.html?code="]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
    const next = new URL(a.href, location.origin).searchParams.get('code');
    e.preventDefault();
    if (next === code) { $('#major-detail [data-tab="tong-quan"]')?.click(); $('#major-head').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    switchTo(next);
  });
  window.addEventListener('popstate', () => {
    const back = params().get('code');
    if (back && back !== code) switchTo(back, { push: false });
  });
})();
