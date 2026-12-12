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


  // ---------- Ước tính chi phí học ----------
  const pct = (t) => { const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(String(t || '')); return m ? Number(m[1].replace(',', '.')) : 0; };
  /** "4 năm (3 năm THPT…)" -> 4; "18 tháng" -> 1.5; không đọc được -> null. */
  function yearsOf(text) {
    const t = String(text || '');
    const y = /(\d+(?:[.,]\d+)?)\s*năm/i.exec(t); if (y) return Number(y[1].replace(',', '.'));
    const mo = /(\d+)\s*tháng/i.exec(t); if (mo) return Math.round((Number(mo[1]) / 12) * 10) / 10;
    return null;
  }
  const calc = { code: '', level: '', years: null, months: 10 };
  async function renderCalc() {
    const host = $('#cost-calc');
    if (!host) return;
    const pool = [...new Set([...selected(), ...hht.saved.list().map((x) => x.code)])];
    const hasFee = (code) => { const x = all.find((m) => m.code === code); return Boolean(x && (x.tuition_per_month_min || x.tuition_per_month_max)); };
    if (!calc.code) calc.code = pool.find(hasFee) || all.find((m) => hasFee(m.code))?.code || pool[0] || all[0]?.code || '';
    const m = calc.code ? await detail(calc.code) : null;
    const lv = m?.levels || [];
    if (!lv.includes(calc.level)) calc.level = lv[0] || '';
    const prog = (m?.programs || []).find((p) => p.level === calc.level);
    if (calc.years === null) calc.years = yearsOf(prog?.duration) || yearsOf(m?.duration) || 2;
    const form = el('form', { class: 'form panel cost-calc', 'data-action': 'cost-noop', noValidate: true },
      el('div', { class: 'form-grid' },
        el('label', {}, el('span', {}, 'Ngành'), el('select', { name: 'code' },
          [...new Set(all.map((x) => x.faculty))].map((f) => el('optgroup', { label: `Khoa ${f}` }, all.filter((x) => x.faculty === f).map((x) => el('option', { value: x.code, selected: x.code === calc.code }, x.name)))))),
        el('label', {}, el('span', {}, 'Hệ'), el('select', { name: 'level' }, lv.map((c) => el('option', { value: c, selected: c === calc.level }, levelName(c))))),
        el('label', {}, el('span', {}, 'Số năm học'), el('input', { name: 'years', type: 'number', min: '0.5', max: '6', step: '0.5', value: String(calc.years) })),
        el('label', {}, el('span', {}, 'Số tháng học mỗi năm'), el('input', { name: 'months', type: 'number', min: '1', max: '12', step: '1', value: String(calc.months) }))),
      costResult(m, prog));
    form.addEventListener('change', (e) => {
      const f = e.currentTarget;
      if (e.target.name === 'code') { calc.code = f.code.value; calc.level = ''; calc.years = null; }
      if (e.target.name === 'level') { calc.level = f.level.value; calc.years = null; }
      if (e.target.name === 'years') calc.years = Math.min(6, Math.max(0.5, Number(f.years.value) || 1));
      if (e.target.name === 'months') calc.months = Math.min(12, Math.max(1, Math.round(Number(f.months.value) || 10)));
      renderCalc();
    });
    host.replaceChildren(form);
  }
  function costResult(m, prog) {
    if (!m) return el('p', { class: 'muted' }, 'Chưa có ngành để tính.');
    const lo = m.tuition_per_month_min || m.tuition_per_month_max; const hi = m.tuition_per_month_max || m.tuition_per_month_min;
    if (!lo) return el('p', { class: 'note mt-s' }, 'Ngành này chưa công bố học phí theo tháng. Em hỏi Trung tâm Tuyển sinh hoặc xem mục Học phí ở trang chi tiết ngành.');
    const months = calc.years * calc.months;
    const appliesLv = !(m.support_levels || []).length || m.support_levels.includes(calc.level);
    const custom = m.support_mode === 'CUSTOM';
    const rate = custom || !appliesLv ? 0 : Math.min(100, pct(m.state_support) + pct(m.enterprise_support));
    const span = (a, b) => (a === b ? money(a) : `${money(a)} – ${money(b)}`);
    const totLo = lo * months; const totHi = hi * months;
    const supLo = Math.round((totLo * rate) / 100); const supHi = Math.round((totHi * rate) / 100);
    const fee = m.fees?.total || 0;
    return el('div', { class: 'cost-out' },
      el('div', { class: 'row' }, el('span', {}, `Học phí ${span(lo, hi)}/tháng × ${months.toLocaleString('vi-VN')} tháng`), el('strong', {}, span(totLo, totHi))),
      rate ? el('div', { class: 'row' }, el('span', {}, `Hỗ trợ học phí ${rate}% (${[m.state_support && `Nhà nước ${m.state_support}`, m.enterprise_support && `Doanh nghiệp ${m.enterprise_support}`].filter(Boolean).join(' + ')})`), el('strong', {}, `− ${span(supLo, supHi)}`))
        : el('div', { class: 'row' }, el('span', { class: 'muted' }, custom ? `Hỗ trợ: ${m.support_custom || 'theo thông báo riêng'}` : appliesLv ? 'Chưa có mức hỗ trợ học phí' : `Hệ ${levelName(calc.level)} không thuộc diện hỗ trợ học phí`), el('span', {}, '–')),
      fee ? el('div', { class: 'row' }, el('span', {}, 'Kinh phí nhập học (một lần)'), el('strong', {}, money(fee))) : null,
      el('div', { class: 'row row--total' }, el('span', {}, 'Ước tính gia đình cần chuẩn bị'), el('strong', {}, span(totLo - supLo + fee, totHi - supHi + fee))),
      el('p', { class: 'tiny muted mb-0' }, `Tính theo ${calc.months} tháng học/năm${prog?.duration ? `; thời gian học hệ này: ${prog.duration}` : ''}. Chưa gồm học bổng, miễn giảm theo đối tượng, ăn ở, đi lại. Mức thu chính thức theo thông báo của Nhà trường.`),
      el('div', { class: 'btn-row' }, el('a', { class: 'btn btn--sm btn--primary', href: `/dang-ky-xet-tuyen.html?major=${encodeURIComponent(m.code)}` }, 'Đăng ký xét tuyển ngành này'),
        hht.saved.button(m.code, m.name)));
  }

  // ---------- Ngành đã lưu ----------
  function renderSaved() {
    const host = $('#saved-majors');
    if (!host) return;
    const list = hht.saved.list().filter((x) => !all.length || all.some((m) => m.code === x.code));
    if (!list.length) {
      host.replaceChildren(el('p', { class: 'muted' }, 'Chưa lưu ngành nào. Bấm "♡ Lưu" ở trang Ngành học hoặc trang chi tiết ngành để giữ lại các ngành em quan tâm.'));
      return;
    }
    const share = `${location.origin}/so-sanh-nganh.html?luu=${list.map((x) => encodeURIComponent(x.code)).join(',')}#da-luu`;
    host.replaceChildren(
      el('div', { class: 'saved-list' }, list.map((x) => el('span', { class: 'chip' },
        el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(x.code)}` }, (all.find((m) => m.code === x.code) || x).name || x.code),
        el('button', { type: 'button', class: 'chip-x', 'data-action': 'saved-toggle', 'data-code': x.code, 'data-name': x.name, 'aria-label': `Bỏ lưu ${x.name}` }, '×')))),
      el('div', { class: 'btn-row mt-s' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'saved-compare', disabled: list.length < 2 }, `So sánh ${Math.min(3, list.length)} ngành đầu`),
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'saved-share', 'data-url': share }, 'Chép đường dẫn gửi qua Zalo'),
        el('a', { class: 'btn btn--sm', href: `https://zalo.me/share?url=${encodeURIComponent(share)}`, target: '_blank', rel: 'noopener' }, 'Chia sẻ Zalo')),
      el('p', { class: 'tiny muted' }, 'Danh sách lưu trên trình duyệt này, không cần đăng nhập. Gửi đường dẫn để bố mẹ, bạn bè mở cùng danh sách.'));
  }
  document.addEventListener('hht-saved', () => { renderSaved(); });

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
    'cost-noop': () => {},
    'saved-compare': () => setSelected(hht.saved.list().slice(0, MAX).map((x) => x.code)).then(() => $('#compare-table').scrollIntoView({ behavior: 'smooth' })),
    async 'saved-share'(b) {
      try { await navigator.clipboard.writeText(b.dataset.url); toast('Đã chép đường dẫn – dán vào Zalo để gửi', 'ok'); } catch { window.prompt('Chép đường dẫn này:', b.dataset.url); }
    },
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
      // Đường dẫn "Ngành đã lưu" bạn bè gửi (?luu=a,b): gộp vào danh sách đã lưu của máy này.
      const shared = (hht.params().get('luu') || '').split(',').map((x) => x.trim()).filter((c) => all.some((m) => m.code === c));
      if (shared.length) {
        const cur = hht.saved.list();
        hht.saved.save([...cur, ...shared.filter((c) => !cur.some((x) => x.code === c)).map((c) => ({ code: c, name: all.find((m) => m.code === c).name }))]);
      }
      await render();
      renderSaved();
      await renderCalc();
    } catch (e) { $('#compare-table').replaceChildren(el('p', { class: 'note note--stop' }, e.message)); }
  })();
})();
