/**
 * Trang Liên hệ: dựng từ dữ liệu Phòng Tuyển sinh quản lý (Admin › Thông tin tuyển sinh › Liên hệ) và tham số liên hệ chung
 * (hotline, email, giờ làm việc, Fanpage, Zalo). Nhóm liên hệ được nhận dạng theo tên để chọn cách trình bày:
 *   "Địa chỉ…" -> thẻ cơ sở + nút chỉ đường;  "…nộp hồ sơ…" -> thẻ nổi bật;  "Hotline tuyển sinh" -> thẻ cán bộ (Gọi / Zalo);
 *   "Hotline…", "Điện thoại…" -> danh bạ;  "Email…" -> danh sách email;  "Website / MXH…" -> nút liên kết;  "Giờ…" -> giờ làm việc.
 * Nhóm có tên khác vẫn hiện dạng danh sách chung, nên Phòng Tuyển sinh thêm nhóm mới không cần sửa mã.
 */
(function () {
  'use strict';
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');
  const parts = (s) => String(s || '').split(/\s*;\s*/).map((x) => x.trim()).filter(Boolean);
  const isPhone = (s) => /^[\d\s().+-]{9,}$/.test(s) && s.replace(/\D/g, '').length >= 9;
  const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
  const isLink = (s) => /^https?:\/\//i.test(s) || /^(www\.|facebook\.com|m\.me|zalo\.me|youtube\.com|tiktok\.com)/i.test(s);
  const telHref = (s) => `tel:${s.replace(/[^\d+]/g, '')}`;
  const zaloHref = (s) => `https://zalo.me/${s.replace(/\D/g, '').replace(/^84/, '0')}`;
  const mapHref = (addr) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
  const url = (s) => (/^https?:\/\//i.test(s) ? s : `https://${s}`);

  const ICONS = {
    phone: 'M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z',
    mail: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm0 2v.4l8 5 8-5V7l-8 5z',
    pin: 'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7zm0 4.5A2.5 2.5 0 1 0 12 11.5 2.5 2.5 0 0 0 12 6.5z',
    chat: 'M4 4h16v12H8l-4 4z',
    clock: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm1 5h-2v6l5 3 1-1.7-4-2.3z',
    calendar: 'M7 2v2H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-2V2h-2v2H9V2zm-1 7h12v10H6z',
    globe: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm6.9 9a8 8 0 0 0-3.1-5.6c.6 1.6 1 3.5 1.1 5.6zm-4 0C14.7 7.7 13.5 5 12 4.1 10.5 5 9.3 7.7 9.1 11zm-7.8 0h2a17 17 0 0 1 1.1-5.6A8 8 0 0 0 5.1 11zm0 2a8 8 0 0 0 3.1 5.6A17 17 0 0 1 7.1 13zm4 0c.2 3.3 1.4 6 2.9 6.9 1.5-.9 2.7-3.6 2.9-6.9zm7.8 0a17 17 0 0 1-1.1 5.6 8 8 0 0 0 3.1-5.6z',
    copy: 'M8 3h11a1 1 0 0 1 1 1v13h-2V5H8zM5 7h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1z',
  };
  function icon(name, cls = 'ci') {
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.setAttribute('class', cls);
    const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name]); p.setAttribute('fill', 'currentColor');
    s.append(p);
    return s;
  }
  const initials = (name) => {
    const w = String(name).replace(/\(.*?\)/g, ' ').replace(/^(cô|thầy|cô giáo|thầy giáo|ms\.?|mr\.?)\s+/i, '').trim().split(/\s+/);
    return (w[w.length - 1] || '?').slice(0, 2).toUpperCase();
  };

  /** Một giá trị liên hệ -> liên kết phù hợp (gọi, email, mở web). */
  function valueNode(v) {
    if (isEmail(v)) return el('a', { href: `mailto:${v}` }, v);
    if (isPhone(v)) return el('a', { href: telHref(v), class: 'tel' }, v);
    if (isLink(v)) return el('a', { href: url(v), target: '_blank', rel: 'noopener' }, v.replace(/^https?:\/\//, '').replace(/\/$/, ''));
    return document.createTextNode(v);
  }
  const copyBtn = (text) => el('button', { type: 'button', class: 'icon-btn', 'data-action': 'copy-text', 'data-text': text, title: `Chép ${text}`, 'aria-label': `Chép ${text}` }, icon('copy', 'ci ci--sm'));

  function classify(group) {
    const g = norm(group);
    if (/nop ho so/.test(g)) return 'SUBMIT';
    if (/dia chi|co so/.test(g)) return 'ADDRESS';
    if (/hotline tuyen sinh|tu van vien|can bo tu van/.test(g)) return 'PEOPLE';
    if (/hotline|dien thoai|tong dai/.test(g)) return 'PHONES';
    if (/email|thu dien tu/.test(g)) return 'EMAIL';
    if (/website|mxh|mang xa hoi|fanpage|kenh/.test(g)) return 'LINKS';
    if (/gio/.test(g)) return 'HOURS';
    return 'OTHER';
  }

  function section(title, sub, body, cls = '') {
    return el('section', { class: `contact-block ${cls}` }, el('div', { class: 'contact-block-head' }, el('h2', {}, title), sub ? el('p', { class: 'small muted mb-0' }, sub) : null), body);
  }

  function addresses(list, submit) {
    const cards = list.map((i, idx) => el('article', { class: `campus-card${idx === 0 ? ' campus-card--main' : ''}` },
      el('div', { class: 'campus-badge' }, icon('pin')),
      el('div', {}, el('h3', {}, i.title), el('p', { class: 'mb-0' }, i.detail),
        el('div', { class: 'btn-row mt-xs' }, el('a', { class: 'btn btn--sm', href: mapHref(i.detail), target: '_blank', rel: 'noopener' }, 'Chỉ đường'), copyBtn(i.detail)))));
    const submitCard = submit.length ? el('div', { class: 'submit-card' },
      el('div', { class: 'submit-card-icon' }, icon('calendar')),
      el('div', {}, el('p', { class: 'eyebrow' }, 'Nơi nộp hồ sơ'),
        submit.map((i) => [el('h3', {}, i.title), el('p', { class: 'mb-0' }, i.detail)]),
        el('div', { class: 'btn-row mt-s' },
          el('a', { class: 'btn btn--primary btn--sm', href: '/dat-lich.html' }, 'Đặt lịch nộp hồ sơ'),
          el('a', { class: 'btn btn--sm', href: '/ho-so.html' }, 'Xem hồ sơ cần chuẩn bị')))) : null;
    return section('Cơ sở đào tạo & nơi nộp hồ sơ', 'Bấm "Chỉ đường" để mở Google Maps.', [submitCard, el('div', { class: 'campus-grid' }, cards)]);
  }

  function people(group, list) {
    return section(group, 'Bấm số để gọi ngay, hoặc nhắn Zalo cho cán bộ tư vấn.', el('div', { class: 'people-grid' }, list.map((i) => {
      const phones = parts(i.detail).filter(isPhone);
      const main = phones[0];
      return el('article', { class: 'person-card' },
        el('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(i.title)),
        el('div', { class: 'person-info' }, el('h3', {}, i.title),
          main ? el('a', { class: 'person-phone', href: telHref(main) }, main) : el('p', { class: 'small mb-0' }, i.detail),
          phones.slice(1).map((p) => el('a', { class: 'small', href: telHref(p) }, p))),
        main ? el('div', { class: 'person-actions' },
          el('a', { class: 'btn btn--sm btn--primary', href: telHref(main), 'aria-label': `Gọi ${i.title}` }, icon('phone', 'ci ci--sm'), 'Gọi'),
          el('a', { class: 'btn btn--sm btn--zalo', href: zaloHref(main), target: '_blank', rel: 'noopener', 'aria-label': `Nhắn Zalo ${i.title}` }, 'Zalo')) : null);
    })));
  }

  /** Thẻ cán bộ tư vấn có ảnh (Phòng Tuyển sinh / chính cán bộ cập nhật ở Admin › Đội ngũ tư vấn). */
  function team(cards) {
    return section('Đội ngũ tư vấn tuyển sinh', 'Bấm số để gọi ngay, hoặc nhắn Zalo cho cán bộ tư vấn.', el('div', { class: 'people-grid people-grid--team' }, cards.map((c) => {
      const zalo = c.zaloPhone || c.phone;
      return el('article', { class: 'person-card' },
        c.photoUrl
          ? el('div', { class: 'avatar avatar--photo' }, el('img', { src: c.photoUrl, alt: `Ảnh ${c.fullName}`, loading: 'lazy', decoding: 'async', width: '64', height: '64' }))
          : el('div', { class: 'avatar', 'aria-hidden': 'true' }, initials(c.fullName)),
        el('div', { class: 'person-info' }, el('h3', {}, c.fullName), c.position ? el('span', { class: 'person-role' }, c.position) : null,
          c.phone ? el('a', { class: 'person-phone', href: telHref(c.phone) }, c.phoneDisplay || c.phone) : null,
          c.email ? el('a', { class: 'small', href: `mailto:${c.email}` }, c.email) : null),
        c.intro ? el('p', { class: 'person-intro' }, c.intro) : null,
        c.phone || zalo ? el('div', { class: 'person-actions' },
          c.phone ? el('a', { class: 'btn btn--sm btn--primary', href: telHref(c.phone), 'aria-label': `Gọi ${c.fullName}` }, icon('phone', 'ci ci--sm'), 'Gọi') : null,
          zalo ? el('a', { class: 'btn btn--sm btn--zalo', href: zaloHref(zalo), target: '_blank', rel: 'noopener', 'aria-label': `Nhắn Zalo ${c.fullName}` }, 'Zalo') : null) : null);
    })));
  }

  function directory(group, list, kind) {
    return section(group, null, el('ul', { class: 'dir-list' }, list.map((i) => el('li', {},
      el('span', { class: 'dir-icon' }, icon(kind === 'EMAIL' ? 'mail' : 'phone')),
      el('span', { class: 'dir-label' }, i.title),
      el('span', { class: 'dir-values' }, parts(i.detail).map((v, idx) => [idx ? el('span', { class: 'sep' }, ' · ') : null, valueNode(v)])),
      parts(i.detail)[0] ? copyBtn(parts(i.detail)[0]) : null))));
  }

  function links(group, list) {
    return section(group, null, el('div', { class: 'link-grid' }, list.flatMap((i) => parts(i.detail).filter(isLink).map((v, idx) => el('a', {
      class: 'link-card', href: url(v), target: '_blank', rel: 'noopener',
    }, icon(/facebook|m\.me/i.test(v) ? 'chat' : 'globe'), el('span', {}, el('strong', {}, idx ? `${i.title} (${idx + 1})` : i.title), el('small', {}, v.replace(/^https?:\/\//, '').replace(/\/$/, ''))))))));
  }

  function generic(group, list) {
    return section(group, null, el('dl', { class: 'spec' }, list.flatMap((i) => [el('dt', {}, i.title), el('dd', {}, parts(i.detail).map((v, idx) => [idx ? '; ' : '', valueNode(v)]))])));
  }

  function emailNodes(addr) {
    const at = addr.indexOf('@');
    return at > 0 ? [addr.slice(0, at + 1), el('wbr'), addr.slice(at + 1)] : addr;
  }
  function quick(cfg) {
    const items = [
      cfg.HOTLINE && { icon: 'phone', label: 'Hotline tuyển sinh', value: cfg.HOTLINE.split(/[;,]/)[0].trim(), href: telHref(cfg.HOTLINE.split(/[;,]/)[0]), cls: 'quick--primary' },
      // Email dài: chiếm cả hàng trên điện thoại và chỉ xuống dòng ngay sau dấu @ (không cắt giữa tên miền).
      cfg.ADMISSION_EMAIL && { icon: 'mail', label: 'Email tuyển sinh', value: emailNodes(cfg.ADMISSION_EMAIL), href: `mailto:${cfg.ADMISSION_EMAIL}`, cls: 'quick--wide' },
      cfg.FANPAGE_URL && { icon: 'chat', label: 'Nhắn tin Fanpage', value: 'Facebook tuyển sinh', href: cfg.FANPAGE_URL, ext: true },
      cfg.ZALO_OA_URL && { icon: 'chat', label: 'Zalo tuyển sinh', value: 'Zalo Official Account', href: cfg.ZALO_OA_URL, ext: true },
      { icon: 'calendar', label: 'Nộp hồ sơ trực tiếp', value: 'Đặt lịch hẹn', href: '/dat-lich.html' },
    ].filter(Boolean);
    $('#contact-quick').replaceChildren(...items.map((q) => el('a', { class: `quick-card ${q.cls || ''}`, href: q.href, ...(q.ext ? { target: '_blank', rel: 'noopener' } : {}) },
      el('span', { class: 'quick-icon' }, icon(q.icon)), el('span', {}, el('small', {}, q.label), el('strong', {}, q.value)))));
  }

  function side(cfg, hours) {
    const hourText = cfg.OFFICE_HOURS_TEXT || hours.map((h) => h.detail).find((d) => !/không công bố|cần bổ sung/i.test(d));
    $('#contact-side').replaceChildren(
      el('div', { class: 'panel side-card' }, el('h3', {}, icon('clock', 'ci ci--title'), 'Giờ làm việc'),
        el('p', { class: 'mb-0' }, hourText || 'Vui lòng gọi hotline trước khi đến.'),
        el('p', { class: 'small muted mt-xs mb-0' }, 'Ngoài giờ, bạn vẫn có thể hỏi trợ lý tư vấn trực tuyến hoặc đặt lịch hẹn.')),
      el('div', { class: 'panel side-card side-card--accent' }, el('h3', {}, icon('chat', 'ci ci--title'), 'Gửi câu hỏi cho cán bộ'),
        el('p', { class: 'small' }, 'Khung tư vấn trực tuyến hoạt động cả ngoài giờ hành chính. Câu hỏi cần trao đổi riêng sẽ được chuyển cho cán bộ tư vấn khi bạn để lại liên hệ.'),
        el('button', { class: 'btn btn--tag', 'data-action': 'toggle-chat' }, 'Mở khung tư vấn')),
      el('div', { class: 'panel side-card' }, el('h3', {}, icon('calendar', 'ci ci--title'), 'Đã đặt lịch hẹn?'),
        el('p', { class: 'small' }, 'Tra cứu, đổi giờ hoặc hủy lịch bằng mã hẹn.'),
        el('a', { class: 'btn btn--sm', href: '/hen.html' }, 'Tra cứu lịch hẹn')));
  }

  async function load() {
    const [{ items }, meta, { cards }] = await Promise.all([
      apiClient.get('/api/handbook/contacts'), hht.meta().catch(() => ({ config: {} })),
      apiClient.get('/api/handbook/contact-cards').catch(() => ({ cards: [] })),
    ]);
    const cfg = meta.config || {};
    // Tiêu đề + lời giới thiệu do Phòng Tuyển sinh/Admin sửa (Admin › Thông tin tuyển sinh › Liên hệ); để trống thì giữ chữ mặc định trong HTML.
    if (cfg.CONTACT_PAGE_TITLE?.trim()) { $('#contact-title').textContent = cfg.CONTACT_PAGE_TITLE.trim(); document.title = `${cfg.CONTACT_PAGE_TITLE.trim()} – Tuyển sinh HHT`; }
    if (cfg.CONTACT_PAGE_INTRO?.trim()) $('#contact-intro').textContent = cfg.CONTACT_PAGE_INTRO.trim();
    const groups = new Map();
    for (const i of items) { if (!groups.has(i.audience)) groups.set(i.audience, []); groups.get(i.audience).push(i); }
    const typed = [...groups].map(([g, list]) => ({ g, list, kind: classify(g) }));
    const of = (k) => typed.filter((t) => t.kind === k);
    quick(cfg);
    const blocks = [];
    const addr = of('ADDRESS').flatMap((t) => t.list);
    const submit = of('SUBMIT').flatMap((t) => t.list);
    if (addr.length || submit.length) blocks.push(addresses(addr, submit));
    if (cards.length) blocks.push(team(cards));
    of('PEOPLE').forEach((t) => blocks.push(people(t.g, t.list)));
    const dirs = [...of('PHONES'), ...of('EMAIL')];
    if (dirs.length) blocks.push(el('div', { class: 'dir-grid' }, dirs.map((t) => directory(t.g, t.list, t.kind))));
    of('LINKS').forEach((t) => blocks.push(links(t.g, t.list)));
    of('OTHER').forEach((t) => blocks.push(generic(t.g, t.list)));
    $('#contacts').replaceChildren(...(blocks.length ? blocks : [el('p', { class: 'note' }, 'Thông tin liên hệ đang được cập nhật. Vui lòng gọi hotline.')]));
    side(cfg, of('HOURS').flatMap((t) => t.list));
  }

  actionDelegate.register({
    async 'copy-text'(b) {
      try { await navigator.clipboard.writeText(b.dataset.text); toast(`Đã chép: ${b.dataset.text}`, 'ok'); } catch { toast('Trình duyệt không cho chép, hãy bôi đen và chép thủ công', 'error'); }
    },
  });
  load().catch((e) => { $('#contacts').replaceChildren(el('p', { class: 'note note--stop' }, e.message)); });
})();
