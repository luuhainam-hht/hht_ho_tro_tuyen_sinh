/**
 * Dùng chung mọi trang công khai: khung đầu/chân trang, tiện ích DOM an toàn (không innerHTML với
 * dữ liệu), toast, hộp xác nhận, nút mở trợ lý ảo, đăng ký Service Worker.
 */
(function () {
  'use strict';

  // replaceChildren gốc không làm phẳng mảng và in chữ "null" cho phần tử rỗng. Các trang dựng DOM
  // bằng el() + điều kiện (a ? el : null) nên chuẩn hóa một lần ở đây thay vì lọc ở mọi chỗ gọi.
  const nativeReplace = Element.prototype.replaceChildren;
  Element.prototype.replaceChildren = function replaceChildren(...kids) {
    return nativeReplace.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  /** el('a', {href, class}, 'chữ', node…) – mọi chuỗi thành textNode -> chống XSS. */
  function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('data-') || k.startsWith('aria-') || ['for', 'role', 'type', 'name', 'value', 'href', 'src', 'id', 'title', 'colspan', 'rowspan', 'scope', 'list', 'min', 'max', 'placeholder', 'autocomplete', 'inputmode', 'maxlength', 'rows', 'target', 'rel', 'tabindex', 'download', 'accept', 'required', 'checked', 'disabled', 'selected', 'open'].includes(k)) {
        if (v === true) n.setAttribute(k, ''); else n.setAttribute(k, v);
      } else if (typeof v === 'function' || typeof v === 'boolean') n[k] = v; // sự kiện / cờ DOM (onclick, hidden…)
      else n.setAttribute(k, v); // list, step, alt, width… : luôn dùng setAttribute, không gán property chỉ-đọc
    }
    for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return n;
  }

  function toast(message, kind = 'info') {
    let box = $('#toast');
    if (!box) { box = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
    box.textContent = message;
    box.dataset.kind = kind;
    box.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { box.hidden = true; }, kind === 'error' ? 6000 : 3500);
  }

  /** Hộp xác nhận thay window.confirm (không chặn luồng, đúng giao diện). */
  function confirmDialog(message, { okText = 'Đồng ý', cancelText = 'Quay lại', danger = false } = {}) {
    return new Promise((resolve) => {
      const dlg = el('dialog', {},
        el('p', {}, message),
        el('div', { class: 'btn-row' },
          el('button', { class: `btn ${danger ? 'btn--danger' : 'btn--primary'}`, value: 'ok' }, okText),
          el('button', { class: 'btn', value: 'cancel' }, cancelText)));
      dlg.addEventListener('click', (e) => { if (e.target.value) { dlg.close(e.target.value); } });
      dlg.addEventListener('close', () => { resolve(dlg.returnValue === 'ok'); dlg.remove(); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  const LEVEL_SHORT = { HE_9_PLUS: 'Hệ 9+', TRUNG_CAP: 'Trung cấp', CAO_DANG: 'Cao đẳng', SO_CAP: 'Sơ cấp' };
  const fmtDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
  const WEEKDAY_VI = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const weekday = (iso) => WEEKDAY_VI[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  const money = (n) => (n ? `${Number(n).toLocaleString('vi-VN')} đ` : '');
  const params = () => new URLSearchParams(location.search);

  let metaPromise = null;
  // Danh mục hệ tuyển sinh do Phòng Tuyển sinh quản lý: điền LEVEL_SHORT khi /api/meta trả về (hệ mới thêm vẫn hiện đúng tên).
  const meta = () => (metaPromise ||= apiClient.get('/api/meta').then((m) => {
    for (const l of m.levelList || []) LEVEL_SHORT[l.code] = l.shortName;
    return m;
  }));
  const resetMeta = () => { metaPromise = null; };

  /**
   * Tên khoa -> liên kết tới trang giới thiệu khoa trên hht.edu.vn (cấu hình FACULTY_PAGES, Phòng Tuyển sinh sửa được).
   * So khớp không phân biệt hoa thường/dấu gạch; khoa chưa có trang thì trả chữ thường.
   */
  const facultyKey = (s) => String(s || '').toLowerCase().replace(/^khoa\s+/, '').replace(/[–—-]/g, '-').replace(/\s+/g, ' ').trim();
  function facultyLink(name, config, { label = name, cls = 'faculty-link' } = {}) {
    const pages = config?.FACULTY_PAGES || {};
    const hit = Object.entries(pages).find(([k]) => facultyKey(k) === facultyKey(name));
    if (!hit) return document.createTextNode(label);
    return el('a', { class: cls, href: hit[1], target: '_blank', rel: 'noopener noreferrer', title: `Giới thiệu Khoa ${name} trên website trường (mở tab mới)` }, label, el('span', { class: 'ext', 'aria-hidden': 'true' }, ' ↗'));
  }

  /**
   * Khối "Kinh phí nhập học": khoản phải nộp (học phí, khoản thu, thu hộ – chi hộ; khoản "trong đó" nằm trong học phí),
   * tổng phải nộp, rồi học bổng đầu vào / miễn giảm theo diện kèm điều kiện. fees = { items, total, payable, reductions, bestCase }.
   */
  const FEE_KIND = { TUITION: 'Học phí', FEE: 'Khoản thu', COLLECT: 'Thu hộ – chi hộ', SCHOLARSHIP: 'Học bổng đầu vào', DISCOUNT: 'Miễn giảm' };
  function feeBox(fees, { title = 'Kinh phí nhập học', levelName = (c) => LEVEL_SHORT[c] || c } = {}) {
    if (!fees || !fees.items?.length) return null;
    const amt = (i) => (i.amount ? money(i.amount) : i.amount_text || '');
    const scope = (i) => (i.level ? el('span', { class: 'fee-scope' }, levelName(i.level)) : null);
    const payRows = fees.payable.map((i) => el('tr', { class: i.in_tuition ? 'fee-sub' : '' },
      el('td', {}, i.in_tuition ? el('span', { class: 'fee-in' }, 'trong đó ') : null, el('strong', {}, i.title), ' ', scope(i),
        el('span', { class: 'fee-kind' }, FEE_KIND[i.kind]), i.note ? el('div', { class: 'small muted' }, i.note) : null),
      el('td', { class: 'fee-amt' }, amt(i))));
    const redRows = fees.reductions.map((i) => el('li', {},
      el('div', { class: 'fee-red-head' }, el('span', { class: `fee-pill fee-pill--${i.kind.toLowerCase()}` }, FEE_KIND[i.kind]), el('strong', {}, i.title), ' ', scope(i),
        el('span', { class: 'fee-red-amt' }, i.amount ? `− ${money(i.amount)}` : i.amount_text || '')),
      i.condition ? el('div', { class: 'small' }, 'Điều kiện: ', i.condition) : null,
      i.note ? el('div', { class: 'small muted' }, i.note) : null));
    return el('section', { class: 'fee-box' },
      el('h3', {}, title),
      payRows.length ? el('table', { class: 'fee-table' }, el('tbody', {}, payRows),
        fees.total ? el('tfoot', {}, el('tr', {}, el('th', {}, 'Tổng nộp khi nhập học'), el('th', { class: 'fee-amt' }, money(fees.total)))) : null) : null,
      redRows.length ? [el('h4', {}, 'Học bổng & miễn giảm'), el('ul', { class: 'fee-red' }, redRows)] : null,
      fees.bestCase !== null && fees.bestCase !== undefined && fees.total && fees.reductions.some((r) => r.amount)
        ? el('p', { class: 'fee-example' }, 'Ví dụ: đạt đủ các học bổng/miễn giảm có số tiền ở trên, ',
          fees.bestCase > 0 ? ['số phải nộp còn khoảng ', el('strong', {}, money(fees.bestCase)), '.'] : [el('strong', {}, 'học bổng/miễn giảm đủ bù toàn bộ khoản nộp khi nhập học'), ' (số tiền cụ thể theo thông báo của Nhà trường).']) : null,
      el('p', { class: 'small muted mb-0' }, 'Mức thu cụ thể theo thông báo nhập học của Nhà trường; vui lòng hỏi Trung tâm Tuyển sinh nếu cần xác nhận.'));
  }

  // ---------- Khung trang ----------
  // [đường dẫn, chữ mặc định, khóa nội dung (Phòng Tuyển sinh sửa ở Quản trị › Nội dung trang web)]. Mục "Giới thiệu" cố định.
  const NAV = [
    ['/', 'Trang chủ', 'nav.home'], ['/nganh.html', 'Ngành học', 'nav.majors'], ['/tin-tuc.html', 'Tin tức', 'nav.news'], ['/ho-so.html', 'Hồ sơ', 'nav.docs'],
    ['/lich-tuyen-sinh.html', 'Lịch tuyển sinh', 'nav.schedule'], ['/cam-nang.html', 'Hỏi đáp', 'nav.faq'], ['/goi-y-nganh.html', 'Gợi ý ngành', 'nav.recommend'], ['/lo-trinh.html', 'Lộ trình học', 'nav.roadmap'],
    ['/thanh-vien.html', 'Giới thiệu', null], ['/lien-he.html', 'Liên hệ', 'nav.contact'],
  ];

  // ---------- Nội dung chữ sửa được (site_contents qua /api/meta › content) ----------
  // Lưu bản gần nhất trên máy để lần mở sau hiện ngay chữ đã sửa, không nháy chữ mặc định.
  const CONTENT_KEY = 'hht.content.v1';
  let CONTENT = {};
  try { CONTENT = JSON.parse(localStorage.getItem(CONTENT_KEY) || '{}') || {}; } catch { CONTENT = {}; }
  /** Chữ của một khóa (hoặc chữ mặc định truyền vào khi chưa có). */
  const content = (key, fallback = '') => {
    const v = CONTENT[key];
    return typeof v === 'string' && v.trim() ? v : fallback;
  };
  /** Khóa dạng "mỗi dòng một mục". */
  const contentLines = (key, fallback = '') => content(key, fallback).split('\n').map((x) => x.trim()).filter(Boolean);
  /** Gắn chữ vào mọi phần tử data-cms (textContent – không chèn HTML) và data-cms-placeholder. */
  function applyContent(root = document) {
    for (const n of root.querySelectorAll('[data-cms]')) {
      const v = content(n.dataset.cms);
      if (v) n.textContent = v;
    }
    for (const n of root.querySelectorAll('[data-cms-placeholder]')) {
      const v = content(n.dataset.cmsPlaceholder);
      if (v) n.setAttribute('placeholder', v);
    }
    const h1 = root.querySelector('h1[data-cms]');
    if (h1 && root === document && !document.body.dataset.keepTitle) document.title = `${h1.textContent} – Tuyển sinh HHT`;
  }

  function renderHeader() {
    const slot = $('[data-layout="header"]');
    if (!slot) return;
    const here = location.pathname === '/index.html' ? '/' : location.pathname;
    const nav = el('nav', { class: 'nav', id: 'site-nav', 'aria-label': 'Điều hướng chính' },
      NAV.map(([href, label, key]) => el('a', { href, 'data-cms': key, 'aria-current': here === href || (href !== '/' && here.startsWith(href.replace('.html', ''))) ? 'page' : null }, key ? content(key, label) : label)));
    const topbar = el('div', { class: 'topbar', role: 'region', 'aria-label': 'Liên hệ nhanh' }, el('div', { class: 'wrap' },
      el('span', {}, 'Hotline tuyển sinh: ', el('a', { href: 'tel:0981670588', id: 'topbar-hotline' }, '0981 670 588')),
      el('span', {}, 'Email: ', el('a', { href: 'mailto:tuyensinh@hht.edu.vn', id: 'topbar-email' }, 'tuyensinh@hht.edu.vn')),
      el('span', { class: 'topbar-right' }, el('a', { href: '/hen.html' }, 'Tra cứu lịch hẹn'), el('a', { href: 'https://hht.edu.vn', target: '_blank', rel: 'noopener' }, 'Website trường'))));
    slot.replaceWith(topbar, el('header', { class: 'site-header' },
      el('a', { class: 'skip', href: '#main' }, 'Bỏ qua, tới nội dung chính'),
      el('div', { class: 'wrap' },
        // Logo đã có tên trường -> không lặp lại chữ bên cạnh.
        el('a', { class: 'brand', href: '/', 'aria-label': 'Trường Cao đẳng Công nghệ cao Hà Nội – Trang chủ tuyển sinh' },
          el('img', { class: 'brand-logo brand-logo--full', src: '/img/logo-hht-full.png', alt: 'HHT – Trường Cao đẳng Công nghệ cao Hà Nội', width: '432', height: '64' })),
        nav,
        el('button', { class: 'btn btn--sm nav-toggle', 'aria-controls': 'site-nav', 'aria-expanded': 'false', 'data-action': 'toggle-nav' }, 'Menu'),
        el('a', { class: 'btn btn--tag btn--sm', href: '/dat-lich.html', 'data-cms': 'header.cta' }, content('header.cta', 'Đặt lịch nộp hồ sơ')))));
  }

  // Tiêu đề chân trang dùng h2 (không phải h3) để thứ tự tiêu đề không nhảy cấp trên trang chỉ có h1.
  async function renderFooter() {
    const slot = $('[data-layout="footer"]');
    if (!slot) return;
    const footer = el('footer', { class: 'site-footer' });
    slot.replaceWith(footer);
    let cfg = {};
    try {
      const m = await meta();
      cfg = m.config;
      if (m.content) {
        CONTENT = m.content;
        try { localStorage.setItem(CONTENT_KEY, JSON.stringify(CONTENT)); } catch { /* chế độ riêng tư */ }
        applyContent();
        document.dispatchEvent(new CustomEvent('hht:content'));
      }
    } catch { /* vẫn hiện chân trang tĩnh */ }
    const hot = $('#topbar-hotline');
    if (hot && cfg.HOTLINE) { hot.textContent = cfg.HOTLINE; hot.href = `tel:${cfg.HOTLINE.replace(/\s/g, '')}`; }
    const mail = $('#topbar-email');
    if (mail && cfg.ADMISSION_EMAIL) { mail.textContent = cfg.ADMISSION_EMAIL; mail.href = `mailto:${cfg.ADMISSION_EMAIL}`; }
    footer.append(el('div', { class: 'wrap' },
      el('div', { class: 'footer-grid' },
        el('div', {},
          el('img', { class: 'footer-logo footer-logo--full', src: '/img/logo-hht-full.png', alt: 'HHT – Trường Cao đẳng Công nghệ cao Hà Nội', width: '432', height: '64' }),
          el('h2', {}, cfg.SCHOOL_NAME || 'Trường Cao đẳng Công nghệ cao Hà Nội'),
          el('p', { 'data-cms': 'footer.address' }, content('footer.address', 'Trung tâm Tuyển sinh & Giải quyết việc làm: tầng 1 nhà A, Cơ sở 1, Phố Nhuệ Giang, Phường Xuân Phương, TP. Hà Nội.')),
          el('p', {}, 'Hotline: ', el('a', { href: `tel:${(cfg.HOTLINE || '').replace(/\s/g, '')}` }, cfg.HOTLINE || ''), ' · Email: ', el('a', { href: `mailto:${cfg.ADMISSION_EMAIL || ''}` }, cfg.ADMISSION_EMAIL || ''))),
        el('div', {}, el('h2', {}, 'Thí sinh'), el('ul', {},
          el('li', {}, el('a', { href: '/nganh.html' }, 'Tra cứu ngành học')),
          el('li', {}, el('a', { href: '/so-sanh-nganh.html' }, 'So sánh ngành')),
          el('li', {}, el('a', { href: '/dang-ky-xet-tuyen.html' }, 'Đăng ký xét tuyển trực tuyến')),
          el('li', {}, el('a', { href: '/dang-ky-xet-tuyen.html?tra-cuu=1#reg-lookup-box' }, 'Tra cứu đăng ký xét tuyển')),
          el('li', {}, el('a', { href: '/su-kien.html' }, 'Ngày hội tư vấn, tham quan Trường')),
          el('li', {}, el('a', { href: '/tin-tuc.html' }, 'Tin tức tuyển sinh')),
          el('li', {}, el('a', { href: '/lo-trinh.html' }, 'Lộ trình học tập')),
          el('li', {}, el('a', { href: '/ho-so.html' }, 'Danh mục hồ sơ cần nộp')),
          el('li', {}, el('a', { href: '/huong-dan-dang-ky.html' }, 'Hướng dẫn đăng ký trực tuyến')),
          el('li', {}, el('a', { href: '/hen.html' }, 'Tra cứu lịch hẹn')))),
        el('div', {}, el('h2', {}, 'Kênh chính thức'), el('ul', {},
          el('li', {}, el('a', { href: 'https://hht.edu.vn', rel: 'noopener', target: '_blank' }, 'Website hht.edu.vn')),
          el('li', {}, el('a', { href: cfg.OFFICIAL_REGISTER_URL || '#', rel: 'noopener', target: '_blank' }, 'Cổng tuyển sinh chính thức')),
          el('li', {}, el('a', { href: cfg.FANPAGE_URL || '#', rel: 'noopener', target: '_blank' }, 'Trang Facebook tuyển sinh')),
          el('li', {}, el('a', { href: '/nguon-du-lieu.html' }, 'Nguồn dữ liệu của hệ thống')),
          el('li', {}, el('a', { href: '/thanh-vien.html' }, 'Nhóm thực hiện sản phẩm'))))),
      el('p', { class: 'footer-note' }, `© ${new Date().getFullYear()} Trường Cao đẳng Công nghệ cao Hà Nội. ${content('footer.note', 'Thông tin tuyển sinh tổng hợp từ các thông báo của Nhà trường; khi có khác biệt, văn bản do Nhà trường ban hành là căn cứ cuối cùng.')}`)));
  }

  // ---------- Trợ lý ảo nổi ----------
  function mountChatLauncher() {
    if (document.body.dataset.noChat !== undefined) return;
    const btn = el('button', { class: 'chat-launcher', 'data-action': 'toggle-chat', 'aria-expanded': 'false', 'aria-controls': 'chat-frame' });
    btn.append(svgChat(), el('span', { 'data-cms': 'chat.launcher' }, content('chat.launcher', 'Tư vấn tuyển sinh')));
    document.body.append(btn);
  }
  function svgChat() {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M4 5h16v11H9l-5 4z');
    s.append(p);
    return s;
  }
  /**
   * Mở khung chat; có thể gửi kèm câu hỏi, mã ngành, hoặc yêu cầu giải thích (explain = 'level:HE_9_PLUS',
   * 'support:NHA_NUOC' – từ bảng Ngành học). Khung đã mở thì gửi postMessage để giữ nguyên cuộc trò chuyện.
   */
  function openChat({ question = '', majorCode = '', explain = '' } = {}) {
    let frame = $('#chat-frame');
    const q = new URLSearchParams();
    if (question) q.set('q', question);
    if (majorCode) q.set('major', majorCode);
    if (explain) q.set('explain', explain);
    q.set('embedded', '1');
    if (!frame) {
      frame = el('iframe', { id: 'chat-frame', class: 'chat-frame', title: 'Tư vấn tuyển sinh', src: `/chat.html?${q}` });
      document.body.append(frame);
    } else if (question || explain) {
      frame.hidden = false;
      frame.contentWindow?.postMessage({ type: 'hht-chat-command', question, majorCode, explain }, location.origin);
    } else if (majorCode) {
      frame.src = `/chat.html?${q}`;
      frame.hidden = false;
    } else frame.hidden = !frame.hidden;
    const btn = $('.chat-launcher');
    if (btn) btn.setAttribute('aria-expanded', String(!frame.hidden));
  }
  window.addEventListener('message', (e) => {
    if (e.origin === location.origin && e.data === 'hht-chat-close') { const f = $('#chat-frame'); if (f) f.hidden = true; }
  });

  actionDelegate.register({
    'toggle-nav'(btn) {
      const nav = $('#site-nav');
      const open = nav.dataset.open !== 'true';
      nav.dataset.open = String(open);
      btn.setAttribute('aria-expanded', String(open));
    },
    'toggle-chat'() { openChat(); },
    'ask'(btn) { openChat({ question: btn.dataset.question || btn.textContent, majorCode: btn.dataset.major || '' }); },
    'print'() { window.print(); },
  });

  /**
   * Thanh tab truy cập được bằng bàn phím (mũi tên trái/phải). tabs: [{ id, label, render: () => Node }].
   * Ghi tab đang mở lên #hash để gửi đường dẫn đúng tab; nội dung tab dựng khi mở lần đầu.
   */
  function tabsView(tabs, { hash = true, cls = '', initial = null, onChange = null } = {}) {
    const bar = el('div', { class: `tabs ${cls}`, role: 'tablist' });
    const panes = el('div', { class: 'tab-panes' });
    const built = new Map();
    const fromHash = hash ? decodeURIComponent(location.hash.slice(1)) : null;
    let current = tabs.find((t) => t.id === fromHash)?.id || initial || tabs[0]?.id;
    function show(id, focus = false) {
      current = id;
      for (const b of bar.children) {
        const on = b.dataset.tab === id;
        b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
        if (on && focus) b.focus();
      }
      if (!built.has(id)) {
        const t = tabs.find((x) => x.id === id);
        const pane = el('div', { class: 'tab-pane', role: 'tabpanel', id: `pane-${id}`, 'aria-labelledby': `tab-${id}` }, t.render());
        built.set(id, pane); panes.append(pane);
      }
      for (const [k, pane] of built) pane.hidden = k !== id;
      if (hash) history.replaceState(null, '', `#${encodeURIComponent(id)}`);
      if (onChange) onChange(id);
    }
    tabs.forEach((t) => bar.append(el('button', { type: 'button', role: 'tab', id: `tab-${t.id}`, 'data-tab': t.id, 'aria-controls': `pane-${t.id}`, class: 'tab' }, t.label,
      t.count !== undefined && t.count !== null ? el('span', { class: 'tab-count' }, String(t.count)) : null)));
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); });
    bar.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
      const ids = tabs.map((t) => t.id); let i = ids.indexOf(current);
      i = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
      e.preventDefault(); show(ids[i], true);
    });
    const wrap = el('div', { class: 'tabs-wrap' }, bar, panes);
    wrap.show = show;
    show(current);
    return wrap;
  }

  /**
   * Văn bản tin tức -> DOM an toàn (không innerHTML). Cú pháp: "## Tiêu đề", "### Tiêu đề nhỏ", "- gạch đầu dòng",
   * "1. danh sách số", dòng trống tách đoạn, **chữ đậm**, [chữ](https://… hoặc /đường-dẫn), [[anh:ID|chú thích]].
   */
  function richText(text) {
    const frag = document.createDocumentFragment();
    const inline = (s) => {
      const out = [];
      const re = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]*)\)/g;
      let last = 0; let m;
      while ((m = re.exec(s))) {
        if (m.index > last) out.push(s.slice(last, m.index));
        if (m[1]) out.push(el('strong', {}, m[1]));
        else out.push(el('a', { href: m[3], ...(m[3].startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, m[2]));
        last = re.lastIndex;
      }
      if (last < s.length) out.push(s.slice(last));
      return out;
    };
    let list = null; let para = [];
    const flushPara = () => { if (para.length) { frag.append(el('p', {}, inline(para.join(' ')))); para = []; } };
    const flushList = () => { if (list) { frag.append(list); list = null; } };
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      const img = /^\[\[anh:(\d+)(?:\|([^\]]*))?\]\]$/.exec(line);
      if (!line) { flushPara(); flushList(); continue; }
      if (img) { flushPara(); flushList(); frag.append(el('figure', { class: 'rich-figure' }, el('img', { src: `/api/media/${img[1]}`, alt: img[2] || '', loading: 'lazy' }), img[2] ? el('figcaption', {}, img[2]) : null)); continue; }
      let m = /^(#{2,3})\s+(.*)$/.exec(line);
      if (m) { flushPara(); flushList(); frag.append(el(m[1].length === 2 ? 'h2' : 'h3', {}, inline(m[2]))); continue; }
      m = /^(?:[-•*]|(\d+)[.)])\s+(.*)$/.exec(line);
      if (m) {
        flushPara();
        const tag = m[1] ? 'ol' : 'ul';
        if (!list || list.tagName.toLowerCase() !== tag) { flushList(); list = el(tag); }
        list.append(el('li', {}, inline(m[2]))); continue;
      }
      flushList(); para.push(line);
    }
    flushPara(); flushList();
    return frag;
  }


  /**
   * So sánh ngành: tối đa 3 ngành lưu ở trình duyệt (localStorage, lỗi thì chỉ giữ trong trang).
   * Nút "+ So sánh" ở danh sách/chi tiết ngành gọi compare.toggle(); thanh "So sánh (n)" hiện ở cuối trang.
   */
  const COMPARE_KEY = 'hht.compare';
  const COMPARE_MAX = 3;
  let compareMem = [];
  const compare = {
    list() { try { const v = JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && x.code).slice(0, COMPARE_MAX) : []; } catch { return compareMem; } },
    save(list) { compareMem = list.slice(0, COMPARE_MAX); try { localStorage.setItem(COMPARE_KEY, JSON.stringify(compareMem)); } catch { /* chế độ riêng tư */ } document.dispatchEvent(new CustomEvent('hht-compare')); },
    has(code) { return compare.list().some((x) => x.code === code); },
    toggle(code, name) {
      const list = compare.list();
      if (list.some((x) => x.code === code)) { compare.save(list.filter((x) => x.code !== code)); return false; }
      if (list.length >= COMPARE_MAX) { toast(`Chỉ so sánh tối đa ${COMPARE_MAX} ngành. Bỏ bớt một ngành trước.`, 'error'); return null; }
      compare.save([...list, { code, name }]); return true;
    },
    url(list = compare.list()) { return `/so-sanh-nganh.html?nganh=${list.map((x) => encodeURIComponent(x.code)).join(',')}`; },
    /** Thanh dưới cùng trang: tên các ngành đã chọn + nút Xem so sánh. */
    tray() {
      let bar = document.getElementById('compare-tray');
      const list = compare.list();
      // Chỉ hiện ở trang Ngành học và Chi tiết ngành (không che biểu mẫu đặt lịch, đăng ký…).
      if (!list.length || !/^\/nganh(-chi-tiet)?(\.html)?$/.test(location.pathname)) { bar?.remove(); return; }
      const node = el('div', { id: 'compare-tray', class: 'compare-tray', role: 'region', 'aria-label': 'Ngành đang chọn để so sánh' },
        el('strong', {}, `So sánh (${list.length}/${COMPARE_MAX}):`),
        el('span', { class: 'compare-tray__names' }, list.map((x) => el('span', { class: 'chip' }, x.name || x.code,
          el('button', { type: 'button', class: 'chip-x', 'data-action': 'compare-remove', 'data-code': x.code, 'aria-label': `Bỏ ${x.name || x.code}` }, '×')))),
        el('a', { class: 'btn btn--sm btn--primary', href: compare.url(list) }, list.length > 1 ? 'Xem so sánh' : 'Chọn thêm ngành để so sánh'),
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'compare-clear' }, 'Bỏ hết'));
      if (bar) bar.replaceWith(node); else document.body.append(node);
    },
    /** Nút bật/tắt dùng ở danh sách và trang chi tiết. */
    button(code, name, { small = true } = {}) {
      const on = compare.has(code);
      return el('button', { type: 'button', class: `btn ${small ? 'btn--sm ' : ''}btn-compare${on ? ' is-on' : ''}`, 'data-action': 'compare-toggle', 'data-code': code, 'data-name': name, 'aria-pressed': String(on) }, on ? '✓ Đang so sánh' : '+ So sánh');
    },
  };

  /**
   * Ngành đã lưu (♡): danh sách ngành thí sinh quan tâm, giữ ở trình duyệt (không cần đăng nhập), xem ở trang So sánh ngành
   * và gửi cả danh sách cho bố mẹ/bạn bè qua Zalo bằng một đường dẫn.
   */
  const SAVED_KEY = 'hht.savedMajors';
  const SAVED_MAX = 20;
  let savedMem = [];
  const saved = {
    list() { try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => x && x.code).slice(0, SAVED_MAX) : []; } catch { return savedMem; } },
    save(list) { savedMem = list.slice(0, SAVED_MAX); try { localStorage.setItem(SAVED_KEY, JSON.stringify(savedMem)); } catch { /* chế độ riêng tư */ } document.dispatchEvent(new CustomEvent('hht-saved')); },
    has(code) { return saved.list().some((x) => x.code === code); },
    toggle(code, name) {
      const list = saved.list();
      if (list.some((x) => x.code === code)) { saved.save(list.filter((x) => x.code !== code)); toast('Đã bỏ khỏi Ngành đã lưu'); return false; }
      if (list.length >= SAVED_MAX) { toast(`Lưu tối đa ${SAVED_MAX} ngành`, 'error'); return null; }
      saved.save([...list, { code, name }]); toast('Đã lưu ngành – xem lại ở trang So sánh ngành', 'ok'); return true;
    },
    button(code, name, { small = true } = {}) {
      const on = saved.has(code);
      return el('button', { type: 'button', class: `btn ${small ? 'btn--sm ' : ''}btn-save${on ? ' is-on' : ''}`, 'data-action': 'saved-toggle', 'data-code': code, 'data-name': name, 'aria-pressed': String(on), title: on ? 'Bỏ lưu ngành' : 'Lưu ngành để xem lại' }, on ? '♥ Đã lưu' : '♡ Lưu');
    },
  };
  document.addEventListener('hht-saved', () => {
    $$('[data-action="saved-toggle"]').forEach((b) => { const on = saved.has(b.dataset.code); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '♥ Đã lưu' : '♡ Lưu'; });
  });
  document.addEventListener('hht-compare', () => {
    compare.tray();
    $$('[data-action="compare-toggle"]').forEach((b) => { const on = compare.has(b.dataset.code); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); b.textContent = on ? '✓ Đang so sánh' : '+ So sánh'; });
  });
  if (window.actionDelegate) {
    actionDelegate.register({
      'compare-toggle': (b) => { compare.toggle(b.dataset.code, b.dataset.name); },
      'saved-toggle': (b) => { saved.toggle(b.dataset.code, b.dataset.name); },
      'compare-remove': (b) => { compare.save(compare.list().filter((x) => x.code !== b.dataset.code)); },
      'compare-clear': () => compare.save([]),
    });
  }


  /**
   * Chọn kênh nhận mã OTP (Zalo / SMS) theo chế độ OTP_MODE. Lựa chọn nhớ trong trình duyệt.
   * DEMO, ZALO_SMS: cho chọn cả hai; ZALO: chỉ Zalo; SMS: chỉ SMS.
   */
  const OTP_CH_KEY = 'hht.otpChannel';
  const otpChannel = {
    offered(mode) { return mode === 'SMS' ? ['SMS'] : mode === 'ZALO' ? ['ZALO'] : ['ZALO', 'SMS']; },
    get(mode) {
      const list = otpChannel.offered(mode);
      let v = null; try { v = localStorage.getItem(OTP_CH_KEY); } catch { /* bỏ qua */ }
      return list.includes(v) ? v : list[0];
    },
    set(v) { try { localStorage.setItem(OTP_CH_KEY, v); } catch { /* bỏ qua */ } },
    /** Ô radio "Nhận mã qua: Zalo | Tin nhắn SMS"; chỉ hiện khi có từ 2 kênh. */
    picker(mode) {
      const list = otpChannel.offered(mode);
      if (list.length < 2) return el('p', { class: 'small muted mb-0' }, `Mã sẽ gửi qua ${list[0] === 'ZALO' ? 'Zalo' : 'tin nhắn SMS'}.`);
      const cur = otpChannel.get(mode);
      const box = el('div', { class: 'otp-ch', role: 'radiogroup', 'aria-label': 'Nhận mã qua' }, el('span', { class: 'small' }, 'Nhận mã qua:'),
        list.map((c) => el('label', { class: 'otp-ch__opt' }, el('input', { type: 'radio', name: 'otpChannel', value: c, checked: c === cur }),
          el('span', {}, c === 'ZALO' ? 'Zalo' : 'Tin nhắn SMS'))));
      box.addEventListener('change', (e) => { if (e.target.name === 'otpChannel') otpChannel.set(e.target.value); });
      return box;
    },
  };


  /** Ô "Điểm học tập" (không bắt buộc, thang 10): giúp Phòng Tuyển sinh biết thí sinh tiềm năng. */
  function scoreField(name, value) {
    return el('label', {}, el('span', {}, 'Điểm trung bình / điểm xét tuyển ', el('span', { class: 'hint' }, '(không bắt buộc, thang 10)')),
      el('input', { name, type: 'text', inputmode: 'decimal', maxlength: '5', autocomplete: 'off', value: value ?? '', placeholder: 'VD: 7.5 hoặc 7,5' }));
  }
  /** Đọc điểm từ ô nhập: '' -> null; ngoài 0–10 -> NaN (để báo lỗi). Nhận cả dấu phẩy. */
  function readScore(raw) {
    const t = String(raw ?? '').trim().replace(',', '.');
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 10 ? Math.round(n * 100) / 100 : NaN;
  }


  /**
   * Khối giới thiệu khoa (tab "Về khoa" trên trang ngành và trang Khoa): thông tin chung, ban chủ nhiệm + giảng viên có ảnh,
   * vị trí chức năng, các nghề đào tạo (từ danh sách ngành), định hướng, thành tích, ảnh. current = mã ngành đang xem.
   */
  function facultyView(f, { current = null, heading = true } = {}) {
    const info = [['Thành lập', f.founded], ['Địa điểm', f.location], ['Điện thoại', f.phone && el('a', { href: `tel:${f.phone.replace(/[^\d+]/g, '')}` }, f.phone)],
      ['Email', f.email && el('a', { href: `mailto:${f.email}` }, f.email)]].filter(([, v]) => v);
    const people = (g) => (f.people || []).filter((p) => p.group === g);
    const card = (p) => el('div', { class: 'fac-person' },
      p.photoUrl ? el('img', { src: p.photoUrl, alt: `Ảnh ${p.name}`, loading: 'lazy', decoding: 'async' }) : el('span', { class: 'fac-person__ph', 'aria-hidden': 'true' }, (p.name.split(' ').pop() || '?')[0]),
      el('div', {}, el('strong', { title: p.name }, p.name), p.title ? el('small', {}, p.title) : null, p.note ? el('small', { class: 'muted' }, p.note) : null));
    const photos = [...(f.coverUrl ? [{ url: f.coverUrl, caption: `Khoa ${f.name}` }] : []), ...(f.gallery || []).filter((g) => g.url !== f.coverUrl)];
    const open = (i) => {
      const img = el('img', { alt: '' }); const cap = el('p', { class: 'small mb-0' });
      const show = () => { img.src = photos[i].url; img.alt = photos[i].caption || ''; cap.textContent = `${photos[i].caption || ''} (${i + 1}/${photos.length})`; };
      const dlg = el('dialog', { class: 'lightbox' }, img, cap, el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { i = (i - 1 + photos.length) % photos.length; show(); } }, '‹ Trước'),
        el('button', { class: 'btn btn--sm', type: 'button', onclick: () => { i = (i + 1) % photos.length; show(); } }, 'Sau ›'),
        el('button', { class: 'btn btn--sm btn--primary', type: 'button', onclick: () => dlg.close() }, 'Đóng')));
      dlg.addEventListener('close', () => dlg.remove());
      document.body.append(dlg); show(); dlg.showModal();
    };
    // Chia thành các tab nhỏ để thí sinh không phải cuộn dài; tab nào không có dữ liệu thì ẩn.
    const tabs = [
      { id: 'gioi-thieu', label: 'Giới thiệu', render: () => el('div', {},
        info.length ? el('dl', { class: 'fac-info' }, info.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v)))) : null,
        f.intro ? [el('h3', {}, 'Vị trí, chức năng'), el('p', { class: 'pre-line' }, f.intro)] : null,
        f.websiteUrl ? el('p', { class: 'small mt-m' }, el('a', { href: f.websiteUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Trang khoa trên website trường ↗')) : null) },
      (f.people || []).length ? { id: 'doi-ngu', label: 'Ban chủ nhiệm & giảng viên', count: f.people.length, render: () => el('div', {},
        people('LEADER').length ? [el('h3', { class: 'mt-0' }, 'Ban chủ nhiệm khoa'), el('div', { class: 'fac-people fac-people--lead' }, people('LEADER').map(card))] : null,
        people('TEACHER').length ? [el('h3', {}, 'Giảng viên'), el('div', { class: 'fac-people' }, people('TEACHER').map(card))] : null) } : null,
      (f.majors || []).length ? { id: 'nghe', label: 'Nghề đào tạo', count: f.majors.length, render: () => el('div', { class: 'fac-majors' }, f.majors.map((m) => el('a', {
        class: `fac-major${m.code === current ? ' is-on' : ''}`, href: `/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`, 'aria-current': m.code === current ? 'page' : null },
      el('strong', {}, m.name), el('small', {}, `${(m.levels || []).map((l) => LEVEL_SHORT[l] || l).join(' · ')}${m.code === current ? ' — đang xem' : ''}`)))) } : null,
      (f.orientations || []).length || (f.achievements || []).length ? { id: 'dinh-huong', label: 'Định hướng & thành tích', render: () => el('div', {},
        (f.orientations || []).length ? [el('h3', { class: 'mt-0' }, 'Định hướng phát triển'), el('ul', { class: 'check-list' }, f.orientations.map((x) => el('li', {}, x)))] : null,
        (f.achievements || []).length ? [el('h3', {}, 'Thành tích nổi bật'), el('ul', {}, f.achievements.map((x) => el('li', {}, x)))] : null) } : null,
      photos.length ? { id: 'anh', label: 'Hình ảnh', count: photos.length, render: () => el('div', { class: 'gallery' }, photos.map((g, i) => {
        const b = el('button', { type: 'button', class: 'gallery-item' }, el('img', { src: g.url, alt: g.caption || `Ảnh Khoa ${f.name}`, loading: 'lazy', decoding: 'async' }), g.caption ? el('span', {}, g.caption) : null);
        b.addEventListener('click', () => open(i));
        return b;
      })) } : null,
    ].filter(Boolean);
    return el('div', { class: 'faculty-view' },
      heading ? el('h2', {}, `Khoa ${f.name}`) : null,
      tabsView(tabs, { hash: false, cls: 'tabs--pill' }));
  }
  /** Thẻ liên hệ khoa (cột phải trang ngành). */
  function facultyContact(f) {
    if (!f.phone && !f.email && !f.location) return null;
    return el('div', { class: 'panel' }, el('h3', {}, `Liên hệ Khoa ${f.name}`),
      el('p', { class: 'small' }, f.phone ? ['📞 ', el('a', { href: `tel:${f.phone.replace(/[^\d+]/g, '')}` }, f.phone), el('br')] : null,
        f.email ? ['✉️ ', el('a', { href: `mailto:${f.email}` }, f.email), el('br')] : null, f.location ? `📍 ${f.location}` : null),
      el('a', { class: 'btn btn--sm', href: `/khoa.html?ten=${encodeURIComponent(f.name)}` }, 'Xem trang khoa'));
  }

  // Script nằm cuối <body> nên khung đầu trang đã có trong DOM: vẽ ngay, không đợi DOMContentLoaded,
  // để trình duyệt không kịp vẽ trang thiếu đầu trang rồi đẩy nội dung xuống (giật trang – CLS).
  function mountLayout() { renderHeader(); applyContent(); renderFooter(); mountChatLauncher(); compare.tray(); }
  if (document.querySelector('[data-layout="header"]') || document.readyState !== 'loading') mountLayout();
  else document.addEventListener('DOMContentLoaded', mountLayout);
  if ('serviceWorker' in navigator && location.hostname !== 'localhost') {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }

  Object.assign(window, { $, $$, el, toast, confirmDialog, openChat, hht: { LEVEL_SHORT, fmtDate, weekday, money, params, meta, resetMeta, facultyLink, feeBox, content, contentLines, applyContent, tabsView, richText, compare, saved, otpChannel, facultyView, facultyContact, scoreField, readScore } });
})();
