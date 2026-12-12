(function () {
  'use strict';
  /**
   * Trang Sự kiện tuyển sinh: danh sách Ngày hội tư vấn / tham quan Trường + đăng ký tham dự
   * (họ tên, SĐT xác thực OTP qua Zalo hoặc SMS, email không bắt buộc, số người đi cùng).
   */
  let cfg = {};
  let events = [];
  const state = { open: null, otp: { phone: null, token: null, sentAt: 0, wait: 60, demo: null, channel: null }, form: {} };
  const otpOn = () => cfg.OTP_REQUIRED !== false;
  const normPhone = (v) => String(v || '').replace(/[\s.-]/g, '').replace(/^\+84/, '0');
  const phoneOk = (v) => /^0\d{9}$/.test(normPhone(v));
  const vn = (iso, o) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...o }).format(new Date(iso));
  const when = (e) => `${vn(e.startsAt, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}, ${vn(e.startsAt, { hour: '2-digit', minute: '2-digit', hour12: false })}${e.endsAt ? ` – ${vn(e.endsAt, { hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}`;

  function otpBlock() {
    if (!otpOn()) return null;
    const phone = normPhone(state.form.phone);
    if (state.otp.token && state.otp.phone === phone) return el('div', { class: 'otp-box otp-box--ok', id: 'otp-box' }, el('strong', {}, '✓ Số điện thoại đã được xác thực'), el('span', { class: 'small muted' }, ` (${phone})`));
    const sent = state.otp.phone && state.otp.phone === phone;
    return el('div', { class: 'otp-box', id: 'otp-box' },
      el('p', { class: 'small mb-0' }, el('strong', {}, 'Xác thực số điện thoại: '), sent ? (state.otp.channel === 'ZALO' ? `mã đã gửi qua Zalo tới ${phone}.` : `mã đã gửi tới ${phone}.`) : 'chọn kênh nhận mã rồi bấm "Gửi mã OTP".'),
      hht.otpChannel.picker(cfg.OTP_MODE),
      state.otp.demo && sent ? el('p', { class: 'note small mb-0' }, 'Chế độ chạy thử – mã của bạn: ', el('strong', {}, state.otp.demo)) : null,
      el('div', { class: 'otp-row' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'ev-otp-send', id: 'otp-send' }, sent ? 'Gửi lại mã' : 'Gửi mã OTP'),
        sent ? el('input', { id: 'otp-code', inputmode: 'numeric', maxlength: '6', placeholder: 'Nhập 6 số', autocomplete: 'one-time-code', 'aria-label': 'Mã OTP' }) : null,
        sent ? el('button', { type: 'button', class: 'btn btn--sm btn--primary', 'data-action': 'ev-otp-verify' }, 'Xác thực') : null));
  }
  const refreshOtp = () => { const b = $('#otp-box'); const n = otpBlock(); if (b && n) b.replaceWith(n); };

  function regForm(e) {
    const f = state.form;
    const form = el('form', { class: 'form mt-s', 'data-action': 'ev-register', 'data-id': e.id, noValidate: true },
      el('div', { class: 'form-grid' },
        el('label', {}, el('span', {}, 'Họ và tên', el('span', { class: 'req' }, ' *')), el('input', { name: 'fullName', maxlength: '100', autocomplete: 'name', value: f.fullName || '' })),
        el('label', {}, el('span', {}, 'Số điện thoại', el('span', { class: 'req' }, ' *')), el('input', { name: 'phone', inputmode: 'tel', maxlength: '15', autocomplete: 'tel', placeholder: '09xxxxxxxx', value: f.phone || '' })),
        el('label', {}, el('span', {}, 'Email ', el('span', { class: 'hint' }, '(không bắt buộc)')), el('input', { name: 'email', type: 'email', maxlength: '254', autocomplete: 'email', value: f.email || '' })),
        el('label', {}, el('span', {}, 'Số người tham dự'), el('select', { name: 'guests' }, [1, 2, 3, 4, 5].map((n) => el('option', { value: String(n), selected: String(n) === String(f.guests || 1) }, n === 1 ? '1 (chỉ em)' : `${n} người (cùng bố mẹ/bạn)`))))),
      otpBlock(),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'consent', checked: Boolean(f.consent) }), el('span', {}, 'Em đồng ý để Nhà trường liên hệ và gửi tin nhắc lịch sự kiện.')),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Đăng ký tham dự'), el('button', { type: 'button', class: 'btn', 'data-action': 'ev-close' }, 'Đóng')));
    form.addEventListener('input', (ev) => {
      const before = normPhone(state.form.phone);
      Object.assign(state.form, Object.fromEntries(new FormData(form)), { consent: form.consent.checked });
      if (ev.target.name === 'phone' && normPhone(state.form.phone) !== before) refreshOtp();
    });
    return form;
  }

  // ---------- Vé QR ----------
  const TICKET_KEY = 'hht.tickets';
  const savedTickets = () => { try { return JSON.parse(localStorage.getItem(TICKET_KEY) || '[]').filter((t) => t && /^SK-/.test(t.code)); } catch { return []; } };
  function rememberTicket(t) {
    try { localStorage.setItem(TICKET_KEY, JSON.stringify([t, ...savedTickets().filter((x) => x.code !== t.code)].slice(0, 5))); } catch { /* chế độ riêng tư */ }
  }
  function ticketPanel(t) {
    const ev = { title: t.event.title, when: when(t.event), location: t.event.location };
    const st = t.event.cancelled ? el('span', { class: 'badge badge--stop' }, 'Sự kiện đã hủy')
      : t.status === 'ATTENDED' ? el('span', { class: 'badge badge--go' }, `Đã điểm danh${t.checkedInAt ? ` lúc ${vn(t.checkedInAt, { hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}`)
        : t.status === 'CANCELLED' ? el('span', { class: 'badge badge--stop' }, 'Đã hủy đăng ký') : el('span', { class: 'badge' }, 'Đã đăng ký');
    return el('article', { class: 'panel ticket-panel mb-m' },
      el('div', { class: 'ticket-panel__info' },
        el('p', { class: 'small mb-0' }, el('strong', {}, 'Vé tham dự của em'), ' ', st),
        el('h2', { class: 'mt-s' }, t.event.title),
        el('p', { class: 'mb-0' }, `🗓 ${ev.when}`),
        t.event.location ? el('p', { class: 'mb-0' }, `📍 ${t.event.location}`) : null,
        el('p', { class: 'small muted' }, `${t.fullName || ''}${t.phone ? ` · ${t.phone}` : ''} · ${t.guests} người`)),
      window.hhtQr ? hhtQr.eventTicketQr({ code: t.code, fullName: t.fullName, guests: t.guests }, ev) : el('p', {}, `Mã vé: ${t.code}`));
  }
  async function showTickets() {
    const host = $('#my-tickets');
    const fromUrl = hht.params().get('ve');
    const codes = [...new Set([fromUrl, ...savedTickets().map((t) => t.code)].filter(Boolean))].slice(0, 3);
    const out = [];
    for (const code of codes) {
      try {
        const { ticket } = await apiClient.get(`/api/events/ticket/${encodeURIComponent(code)}`);
        // Vé của sự kiện đã qua hơn 1 ngày: không hiện nữa (trừ khi mở bằng đường dẫn vé).
        if (code === fromUrl || new Date(ticket.event.endsAt || ticket.event.startsAt) > Date.now() - 864e5) out.push(ticketPanel(ticket));
        if (code === fromUrl) rememberTicket({ code: ticket.code });
      } catch (e) { if (code === fromUrl) out.push(el('p', { class: 'note note--stop' }, e.message)); }
    }
    host.replaceChildren(...out);
  }

  function render() {
    const host = $('#events');
    if (!events.length) {
      host.replaceChildren(el('div', { class: 'empty-box' }, el('p', {}, 'Hiện chưa có sự kiện nào sắp diễn ra.'),
        el('p', { class: 'small muted' }, 'Em vẫn có thể đặt lịch đến Trường nộp hồ sơ hoặc hỏi cán bộ tư vấn bất cứ lúc nào.'),
        el('div', { class: 'btn-row' }, el('a', { class: 'btn btn--primary', href: '/dat-lich.html' }, 'Đặt lịch nộp hồ sơ'), el('a', { class: 'btn', href: '/lien-he.html' }, 'Liên hệ tư vấn'))));
      return;
    }
    host.replaceChildren(...events.map((e) => el('article', { class: 'panel mb-m', id: `su-kien-${e.id}` },
      el('p', { class: 'small mb-0' }, el('span', { class: 'badge' }, e.kindLabel), ' ', e.open ? null : el('span', { class: 'badge badge--warn' }, e.remaining === 0 ? 'Đã đủ chỗ' : 'Đã đóng đăng ký')),
      el('h2', { class: 'mt-s' }, e.title),
      el('p', { class: 'lede mb-0' }, `🗓 ${when(e)}`),
      e.location ? el('p', { class: 'mb-0' }, `📍 ${e.location}`) : null,
      e.capacity ? el('p', { class: 'small muted' }, e.remaining ? `Còn ${e.remaining}/${e.capacity} chỗ` : 'Đã đủ chỗ') : null,
      e.description ? el('div', { class: 'mt-s' }, hht.richText ? hht.richText(e.description) : e.description) : null,
      state.open === e.id ? regForm(e) : e.open ? el('div', { class: 'btn-row mt-s' }, el('button', { class: 'btn btn--primary', 'data-action': 'ev-open', 'data-id': e.id }, 'Đăng ký tham dự')) : null)));
  }

  actionDelegate.register({
    'ev-open'(b) { state.open = Number(b.dataset.id); render(); $(`#su-kien-${b.dataset.id} input[name="fullName"]`)?.focus(); },
    'ev-close'() { state.open = null; render(); },
    async 'ev-otp-send'(b) {
      const phone = normPhone(state.form.phone);
      if (!phoneOk(phone)) { toast('Số điện thoại chưa đúng (10 số, bắt đầu bằng 0)', 'error'); return; }
      b.disabled = true;
      try {
        const r = await apiClient.post('/api/appointments/otp/send', { phone, channel: hht.otpChannel.get(cfg.OTP_MODE) });
        state.otp = { phone, token: null, sentAt: Date.now(), wait: r.resendAfterSeconds || 60, demo: r.demoCode || null, channel: r.channel || null };
        toast(r.demoCode ? `Chế độ chạy thử – mã OTP: ${r.demoCode}` : r.channel === 'ZALO' ? 'Đã gửi mã qua Zalo' : 'Đã gửi mã OTP qua tin nhắn', 'ok');
        refreshOtp(); $('#otp-code')?.focus();
      } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    },
    async 'ev-otp-verify'() {
      const code = ($('#otp-code')?.value || '').trim();
      if (!/^\d{6}$/.test(code)) { toast('Nhập đủ 6 số của mã OTP', 'error'); return; }
      try {
        const r = await apiClient.post('/api/appointments/otp/verify', { phone: state.otp.phone, code });
        state.otp.token = r.otpToken; state.otp.demo = null; refreshOtp(); toast('Đã xác thực số điện thoại', 'ok');
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'ev-register'(f) {
      Object.assign(state.form, Object.fromEntries(new FormData(f)), { consent: f.consent.checked });
      const x = state.form; const phone = normPhone(x.phone);
      if (!String(x.fullName || '').trim() || !phone) { toast('Vui lòng nhập họ tên và số điện thoại', 'error'); return; }
      if (!phoneOk(phone)) { toast('Số điện thoại chưa đúng (10 số, bắt đầu bằng 0)', 'error'); return; }
      if (x.email && !f.email.checkValidity()) { toast('Email chưa đúng định dạng', 'error'); return; }
      if (!x.consent) { toast('Vui lòng tích ô đồng ý', 'error'); return; }
      const verified = state.otp.token && state.otp.phone === phone;
      if (otpOn() && !verified) { toast('Vui lòng xác thực số điện thoại bằng mã OTP', 'error'); $('#otp-send')?.focus(); return; }
      const btn = f.querySelector('button[type="submit"]'); btn.disabled = true;
      try {
        const r = await apiClient.post(`/api/events/${f.dataset.id}/register`, {
          fullName: x.fullName.trim(), phone, email: x.email?.trim() || null, guests: Number(x.guests) || 1, consent: true, otpToken: verified ? state.otp.token : null,
        });
        const e = events.find((i) => i.id === Number(f.dataset.id));
        state.open = null; state.otp.token = null;
        events = events.map((i) => (i.id === r.event.id ? { ...i, ...r.event } : i));
        render();
        if (r.ticket) rememberTicket({ code: r.ticket.code });
        $(`#su-kien-${f.dataset.id}`).append(el('div', { class: 'note note--go mt-s' }, el('strong', {}, r.updated ? 'Đã cập nhật đăng ký của em. ' : 'Đăng ký thành công! '),
          `Hẹn gặp em ${when(e)}${e.location ? ` tại ${e.location}` : ''}. Chiều hôm trước Nhà trường sẽ nhắn tin nhắc lịch.`),
        r.ticket && window.hhtQr ? hhtQr.eventTicketQr(r.ticket, { title: e.title, when: when(e), location: e.location }) : null);
        toast('Đã đăng ký tham dự', 'ok');
      } catch (e) {
        btn.disabled = false; toast(e.message, 'error');
        if (e.code === 'OTP_INVALID') { state.otp.token = null; refreshOtp(); }
      }
    },
  });

  (async () => {
    try {
      const [meta, list] = await Promise.all([hht.meta(), apiClient.get('/api/events')]);
      cfg = meta.config || {};
      events = list.items || [];
      render();
      showTickets();
      const id = /su-kien-(\d+)/.exec(location.hash)?.[1];
      if (id) $(`#su-kien-${id}`)?.scrollIntoView();
    } catch (e) { $('#events').replaceChildren(el('p', { class: 'note note--stop' }, e.message)); }
  })();
})();
