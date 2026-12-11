(function () {
  'use strict';
  /**
   * So sánh 2–3 ngành cạnh nhau. Danh sách lấy từ đường dẫn (?nganh=a,b,c – gửi được cho bạn bè) hoặc từ
   * các ngành thí sinh đã bấm "+ So sánh". Dữ liệu là dữ liệu ngành Phòng Tuyển sinh/Khoa cập nhật.
   */
  const { money, compare } = hht;
  const MAX = 3;
  let LEVELS = [];
  let all = [];
  const cache = new Map();
  const dash = (t = '–') => el('span', { class: 'muted' }, t);

  const levelName = (code) => (LEVELS.find((l) => l.code === code) || { abbr: code }).abbr;
  const listOf = (arr) => (arr?.length ? el('ul', { class: 'cmp-list' }, arr.map((x) => el('li', {}, x))) : dash());
  const salary = (m) => (m.salary_min || m.salary_max
    ? `${m.salary_min ? (m.salary_min / 1e6).toLocaleString('vi-VN') : '…'} – ${m.salary_max ? (m.salary_max / 1e6).toLocaleString('vi-VN') : '…'} triệu/tháng` : null);
  function tuition(m) {
    const lo = m.tuition_per_month_min; const hi = m.tuition_per_month_max;
    return lo || hi ? `${money(lo || hi)}${hi && lo && hi !== lo ? ` – ${money(hi)}` : ''}/tháng` : null;
  }
  function support(m) {
    if (m.support_mode === 'CUSTOM') return m.support_custom || null;
    const s = [m.state_support && `Nhà nước ${m.state_support}`, m.enterprise_support && `Doanh nghiệp ${m.enterprise_support}`].filter(Boolean).join(' + ');
    const only = (m.support_levels || []).filter((l) => (m.levels || []).includes(l));
    return s ? `${s}${only.length ? ` – chỉ hệ ${only.map(levelName).join(', ')}` : ''}${m.support_needs_verify ? ' (cần xác nhận với Trung tâm)' : ''}` : null;
  }
  function quota(m) {
    const parts = (m.programs || []).map((p) => {
      const n = (p.quota_cs1 || 0) + (p.quota_cs2 || 0) + (p.quota_cs3 || 0);
      return n ? `${levelName(p.level)}: ${n}` : null;
    }).filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  }
  function duration(m) {
    const ps = (m.programs || []).filter((p) => p.duration).map((p) => `${levelName(p.level)}: ${p.duration}`);
    return ps.length ? listOf(ps) : (m.duration || null);
  }

  /** Hàng so sánh: [nhãn, hàm lấy giá trị, hàm "tốt nhất" (tùy chọn)]. */
  const ROWS = [
    ['Hệ tuyển', (m) => (m.levels?.length ? [...m.levels].sort((a, b) => LEVELS.findIndex((l) => l.code === a) - LEVELS.findIndex((l) => l.code === b)).map(levelName).join(', ') : null)],
    ['Thời gian học', duration],
    ['Học phí', tuition],
    ['Hỗ trợ học phí', support],
    ['Chỉ tiêu', quota],
    ['Phương thức xét tuyển', (m) => (m.admission_methods?.length ? listOf(m.admission_methods) : null)],
    ['Điểm nổi bật', (m) => (m.highlights?.length ? listOf(m.highlights) : null)],
    ['Ra trường làm', (m) => (m.career_paths?.length ? listOf(m.career_paths) : null)],
    ['Kỹ năng đạt được', (m) => (m.skills?.length ? listOf(m.skills) : null)],
    ['Thu nhập khởi điểm', salary, (ms) => {
      const vals = ms.map((m) => m.salary_max || m.salary_min || 0);
      const best = Math.max(...vals);
      return vals.filter((x) => x).length > 1 ? vals.map((x) => x === best) : [];
    }],
    ['Việc làm sau tốt nghiệp', (m) => (m.job_placement ? `✓ Có giới thiệu việc làm${m.placement_note ? ` – ${m.placement_note}` : ''}` : null)],
    ['Cơ sở vật chất', (m) => m.facilities || null],
    ['Kinh phí nhập học', (m) => (m.fees?.total ? money(m.fees.total) : null)],
  ];

  async function detail(code) {
    if (!cache.has(code)) cache.set(code, apiClient.get(`/api/handbook/majors/${encodeURIComponent(code)}`).then((r) => r.major).catch(() => null));
    return cache.get(code);
  }

  function selected() {
    const fromUrl = (hht.params().get('nganh') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, MAX);
    return fromUrl.length ? fromUrl : compare.list().map((x) => x.code);
  }
  function setSelected(codes) {
    const list = codes.slice(0, MAX).map((c) => ({ code: c, name: (all.find((m) => m.code === c) || {}).name || c }));
    compare.save(list);
    history.replaceState(null, '', list.length ? compare.url(list) : location.pathname);
    return render();
  }

  function picker(codes) {
    const opts = all.filter((m) => !codes.includes(m.code));
    const sel = el('select', { id: 'cmp-add', 'aria-label': 'Chọn ngành để thêm vào so sánh', disabled: codes.length >= MAX },
      el('option', { value: '' }, codes.length >= MAX ? `Đã đủ ${MAX} ngành` : '+ Thêm ngành để so sánh…'),
      [...new Set(opts.map((m) => m.faculty))].map((f) => el('optgroup', { label: `Khoa ${f}` }, opts.filter((m) => m.faculty === f).map((m) => el('option', { value: m.code }, m.name)))));
    sel.addEventListener('change', () => { if (sel.value) setSelected([...codes, sel.value]); });
    return el('div', { class: 'compare-bar__inner' },
      el('label', { class: 'compare-bar__pick' }, sel),
      codes.length ? el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'cmp-share' }, 'Chép đường dẫn gửi bạn bè') : null,
      codes.length ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'cmp-clear' }, 'Bỏ hết') : null);
  }

  async function render() {
    const codes = selected();
    $('#compare-bar').replaceChildren(picker(codes));
    const host = $('#compare-table');
    if (!codes.length) {
      host.replaceChildren(el('div', { class: 'empty-box' },
        el('p', {}, 'Chưa có ngành nào để so sánh.'),
        el('p', { class: 'small muted' }, 'Chọn ngành ở ô phía trên, hoặc vào trang Ngành học và bấm "+ So sánh" ở các ngành em quan tâm.'),
        el('a', { class: 'btn btn--primary', href: '/nganh.html' }, 'Mở trang Ngành học')));
      return;
    }
    const majors = (await Promise.all(codes.map(detail))).filter(Boolean);
    if (majors.length !== codes.length) { toast('Có ngành không còn tuyển, đã bỏ khỏi danh sách so sánh', 'error'); return setSelected(majors.map((m) => m.code)); }
    const head = el('tr', {}, el('th', { scope: 'col', class: 'cmp-corner' }, majors.length < 2 ? el('span', { class: 'small muted' }, 'Chọn thêm ít nhất 1 ngành') : ''),
      majors.map((m) => el('th', { scope: 'col', class: 'cmp-major' },
        m.cover_url ? el('img', { src: m.cover_url, alt: '', loading: 'lazy' }) : null,
        el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}` }, m.name),
        el('div', { class: 'small muted' }, `Khoa ${m.faculty}`),
        m.quota_status?.status === 'FULL' ? el('span', { class: 'badge badge--stop' }, 'Đã đủ chỉ tiêu') : m.quota_status?.status === 'WARN' ? el('span', { class: 'badge badge--warn' }, `Chỉ còn ${m.quota_status.remaining} suất`) : null,
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost cmp-remove', 'data-action': 'cmp-remove', 'data-code': m.code, 'aria-label': `Bỏ ${m.name} khỏi so sánh` }, '× Bỏ'))));
    let anyBest = false;
    const rows = ROWS.map(([label, fn, bestFn]) => {
      const vals = majors.map(fn);
      if (vals.every((x) => x === null || x === undefined || x === '')) return null;
      const best = bestFn ? bestFn(majors) : [];
      if (best.some(Boolean)) anyBest = true;
      return el('tr', {}, el('th', { scope: 'row' }, label),
        vals.map((x, i) => el('td', {}, x === null || x === undefined || x === '' ? dash('Chưa có thông tin') : best[i] ? el('span', { class: 'cmp-best' }, x) : x)));
    }).filter(Boolean);
    const actions = el('tr', { class: 'cmp-actions' }, el('th', { scope: 'row' }, ''), majors.map((m) => el('td', {}, el('div', { class: 'btn-row' },
      el('a', { class: 'btn btn--sm btn--primary', href: `/dang-ky-xet-tuyen.html?major=${encodeURIComponent(m.code)}` }, 'Đăng ký xét tuyển'),
      el('a', { class: 'btn btn--sm', href: `/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}` }, 'Xem chi tiết')))));
    host.replaceChildren(
      el('div', { class: 'table-wrap cmp-wrap' }, el('table', { class: `table cmp cmp--${majors.length}` }, el('thead', {}, head), el('tbody', {}, ...rows, actions))),
      el('p', { class: 'small muted mt-s' }, anyBest ? 'Ô được tô xanh: cao nhất trong các ngành đang so sánh. ' : '', 'Thông tin do Phòng Tuyển sinh và các Khoa cập nhật; khi có khác biệt, thông báo của Nhà trường là căn cứ cuối cùng.'));
    return undefined;
  }

  actionDelegate.register({
    'cmp-remove': (b) => setSelected(selected().filter((c) => c !== b.dataset.code)),
    'cmp-clear': () => setSelected([]),
    async 'cmp-share'() {
      const url = new URL(compare.url(), location.origin).href;
      try { await navigator.clipboard.writeText(url); toast('Đã chép đường dẫn – dán vào Zalo/Messenger để gửi', 'ok'); } catch { window.prompt('Chép đường dẫn này:', url); }
    },
  });

  (async () => {
    try {
      const [meta, list] = await Promise.all([hht.meta(), apiClient.get('/api/handbook/majors')]);
      LEVELS = meta.levelList || [];
      all = list.majors || [];
      // Mở từ đường dẫn bạn bè gửi: lưu luôn danh sách đó để thanh "So sánh" ở các trang khác khớp.
      const codes = selected().filter((c) => all.some((m) => m.code === c));
      if (hht.params().get('nganh')) compare.save(codes.map((c) => ({ code: c, name: all.find((m) => m.code === c).name })));
      await render();
    } catch (e) { $('#compare-table').replaceChildren(el('p', { class: 'note note--stop' }, e.message)); }
  })();
})();
