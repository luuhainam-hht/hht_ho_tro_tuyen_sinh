(function () {
  'use strict';
  /**
   * Đăng ký xét tuyển trực tuyến: 1) họ tên, SĐT, email, địa chỉ  2) 1–3 nguyện vọng (ngành + hệ)  3) xác thực SĐT (OTP) và gửi.
   * Không nhận ảnh, CCCD hay giấy tờ: hồ sơ gốc mang tới Trường khi đặt lịch nộp hồ sơ.
   * Bản nháp (không gồm mã OTP) lưu ở trình duyệt để mở lại không phải nhập lại.
   */
  const { params } = hht;
  const DRAFT_KEY = 'hht.registerDraft';
  const MAX = 3;
  const root = $('#register');
  let cfg = {};
  let majors = [];
  let levels = [];
  const state = {
    step: 0,
    contact: { fullName: '', phone: '', email: '', address: '' },
    wishes: [{ majorCode: '', level: '' }],
    consent: false,
    otp: { phone: null, token: null, sentAt: 0, wait: 60, demo: null, channel: null },
  };

  const normPhone = (v) => String(v || '').replace(/[\s.-]/g, '').replace(/^\+84/, '0');
  const phoneOk = (v) => /^0\d{9}$/.test(normPhone(v));
  const otpOn = () => cfg.OTP_REQUIRED !== false;
  const req = () => el('span', { class: 'req', 'aria-hidden': 'true' }, ' *');
  const majorOf = (code) => majors.find((m) => m.code === code);
  const levelOf = (code) => levels.find((l) => l.code === code);

  function saveDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ contact: state.contact, wishes: state.wishes })); } catch { /* bỏ qua */ }
  }
  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      if (d?.contact) Object.assign(state.contact, d.contact);
      if (Array.isArray(d?.wishes) && d.wishes.length) state.wishes = d.wishes.slice(0, MAX);
    } catch { /* bỏ qua */ }
  }

  function stepper() {
    $$('#stepper li').forEach((li, i) => {
      li.classList.toggle('done', i < state.step);
      if (i === state.step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  }

  // ----- Bước 1: thông tin liên hệ -----
  function step1() {
    const c = state.contact;
    const form = el('form', { class: 'form panel', 'data-action': 'step1', noValidate: true },
      el('h2', {}, 'Thông tin liên hệ'),
      el('p', { class: 'small muted' }, 'Các ô có dấu * là bắt buộc. Nhà trường chỉ dùng thông tin này để liên hệ xét tuyển.'),
      el('div', { class: 'form-grid' },
        el('label', {}, el('span', {}, 'Họ và tên', req()), el('input', { name: 'fullName', maxlength: '100', autocomplete: 'name', required: true, value: c.fullName })),
        el('label', {}, el('span', {}, 'Số điện thoại', req()), el('input', { name: 'phone', inputmode: 'tel', maxlength: '15', autocomplete: 'tel', required: true, value: c.phone, placeholder: '09xxxxxxxx' })),
        el('label', {}, el('span', {}, 'Email ', el('span', { class: 'hint' }, '(không bắt buộc)')), el('input', { name: 'email', type: 'email', maxlength: '254', autocomplete: 'email', value: c.email }))),
      el('label', {}, el('span', {}, 'Địa chỉ thường trú ', el('span', { class: 'hint' }, '(không bắt buộc)')),
        el('input', { name: 'address', maxlength: '300', autocomplete: 'street-address', value: c.address, placeholder: 'Số nhà, thôn/xóm, xã/phường, tỉnh/thành phố' })),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Tiếp tục')));
    form.addEventListener('input', () => { Object.assign(state.contact, Object.fromEntries(new FormData(form))); saveDraft(); });
    root.replaceChildren(form);
  }

  // ----- Bước 2: nguyện vọng -----
  function majorSelect(w, i) {
    const taken = new Set(state.wishes.filter((x, j) => j !== i && x.majorCode).map((x) => x.majorCode));
    const avail = majors.filter((m) => !taken.has(m.code));
    const faculties = [...new Set(avail.map((m) => m.faculty))];
    return el('select', { 'data-i': String(i), 'data-field': 'majorCode', 'aria-label': `Ngành nguyện vọng ${i + 1}` },
      el('option', { value: '' }, '– Chọn ngành –'),
      faculties.map((f) => el('optgroup', { label: `Khoa ${f}` }, avail.filter((m) => m.faculty === f).map((m) => el('option', { value: m.code, selected: m.code === w.majorCode }, m.name)))));
  }
  function levelSelect(w, i) {
    const m = majorOf(w.majorCode);
    const opts = m ? levels.filter((l) => m.levels.includes(l.code)) : [];
    return el('select', { 'data-i': String(i), 'data-field': 'level', 'aria-label': `Hệ nguyện vọng ${i + 1}`, disabled: !m },
      el('option', { value: '' }, m ? '– Chọn hệ –' : 'Chọn ngành trước'),
      opts.map((l) => el('option', { value: l.code, selected: l.code === w.level }, l.name)));
  }
  function step2() {
    const box = el('div', { class: 'form panel' },
      el('h2', {}, 'Nguyện vọng'),
      el('p', { class: 'small muted' }, `Chọn 1 đến ${MAX} ngành theo thứ tự ưu tiên (nguyện vọng 1 là ngành em muốn học nhất).`),
      el('div', { class: 'wish-list' }, state.wishes.map((w, i) => el('div', { class: 'wish' },
        el('b', { class: 'wish-no', 'aria-hidden': 'true' }, String(i + 1)),
        el('label', {}, el('span', {}, `Ngành – nguyện vọng ${i + 1}`, i === 0 ? req() : null), majorSelect(w, i)),
        el('label', {}, el('span', {}, 'Hệ đào tạo', i === 0 ? req() : null), levelSelect(w, i)),
        state.wishes.length > 1 ? el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'wish-remove', 'data-i': String(i), 'aria-label': `Bỏ nguyện vọng ${i + 1}` }, '× Bỏ') : null))),
      state.wishes.length < MAX ? el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'wish-add' }, `+ Thêm nguyện vọng ${state.wishes.length + 1} (không bắt buộc)`) : null,
      el('p', { class: 'small mt-s' }, 'Chưa chắc chọn ngành nào? ', el('a', { href: '/goi-y-nganh.html' }, 'Làm khảo sát gợi ý ngành'), ' hoặc ', el('a', { href: '/so-sanh-nganh.html' }, 'so sánh các ngành'), '.'),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', 'data-action': 'back' }, 'Quay lại'), el('button', { type: 'button', class: 'btn btn--primary', 'data-action': 'step2' }, 'Tiếp tục')));
    box.addEventListener('change', (e) => {
      const t = e.target; const i = Number(t.dataset.i);
      if (!t.dataset.field || !state.wishes[i]) return;
      state.wishes[i][t.dataset.field] = t.value;
      if (t.dataset.field === 'majorCode') {
        const m = majorOf(t.value);
        state.wishes[i].level = m && m.levels.length === 1 ? m.levels[0] : (m && m.levels.includes(state.wishes[i].level) ? state.wishes[i].level : '');
        saveDraft(); step2(); $(`select[data-i="${i}"][data-field="level"]`)?.focus(); return;
      }
      saveDraft();
    });
    root.replaceChildren(box);
  }

  // ----- Bước 3: xác nhận, OTP, gửi -----
  function otpBlock() {
    if (!otpOn()) return null;
    const phone = normPhone(state.contact.phone);
    if (state.otp.token && state.otp.phone === phone) return el('div', { class: 'otp-box otp-box--ok', id: 'otp-box' }, el('strong', {}, '✓ Số điện thoại đã được xác thực'), el('span', { class: 'small muted' }, ` (${phone})`));
    const sent = state.otp.phone === phone;
    const zalo = cfg.OTP_MODE === 'ZALO' || cfg.OTP_MODE === 'ZALO_SMS';
    return el('div', { class: 'otp-box', id: 'otp-box' },
      el('p', { class: 'small mb-0' }, el('strong', {}, 'Xác thực số điện thoại: '),
        sent ? (state.otp.channel === 'ZALO' ? `mã 6 số đã gửi qua Zalo tới ${phone} – mở Zalo để xem tin của Trường.` : `mã 6 số đã gửi tới ${phone}.`)
          : (zalo ? 'bấm "Gửi mã OTP" để nhận mã qua Zalo.' : 'bấm "Gửi mã OTP" để nhận mã qua tin nhắn.')),
      state.otp.demo && sent ? el('p', { class: 'note small mb-0' }, 'Chế độ chạy thử (chưa kết nối nhà mạng) – mã của bạn: ', el('strong', {}, state.otp.demo)) : null,
      el('div', { class: 'otp-row' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'otp-send', id: 'otp-send' }, sent ? 'Gửi lại mã' : 'Gửi mã OTP'),
        sent ? el('input', { id: 'otp-code', inputmode: 'numeric', maxlength: '6', placeholder: 'Nhập 6 số', autocomplete: 'one-time-code', 'aria-label': 'Mã OTP' }) : null,
        sent ? el('button', { type: 'button', class: 'btn btn--sm btn--primary', 'data-action': 'otp-verify' }, 'Xác thực') : null),
      el('span', { class: 'hint', id: 'otp-wait' }));
  }
  function refreshOtp() { const box = $('#otp-box'); const n = otpBlock(); if (box && n) box.replaceWith(n); tickWait(); }
  function tickWait() {
    clearInterval(tickWait.t);
    const btn = $('#otp-send'); const w = $('#otp-wait');
    if (!btn || !state.otp.sentAt) return;
    const run = () => {
      const left = Math.ceil(state.otp.wait - (Date.now() - state.otp.sentAt) / 1000);
      btn.disabled = left > 0; if (w) w.textContent = left > 0 ? `Có thể gửi lại sau ${left} giây` : '';
      if (left <= 0) clearInterval(tickWait.t);
    };
    run(); tickWait.t = setInterval(run, 1000);
  }
  const wishLabel = (w) => {
    const m = majorOf(w.majorCode); const l = levelOf(w.level);
    return `${m ? m.name : w.majorCode}${l ? ` – ${l.shortName}` : ''}`;
  };
  function step3() {
    const c = state.contact;
    const wishes = state.wishes.filter((w) => w.majorCode);
    const box = el('form', { class: 'form panel', 'data-action': 'submit', noValidate: true },
      el('h2', {}, 'Xác nhận thông tin'),
      el('dl', { class: 'spec' },
        el('dt', {}, 'Họ và tên'), el('dd', {}, c.fullName),
        el('dt', {}, 'Số điện thoại'), el('dd', {}, normPhone(c.phone)),
        c.email ? [el('dt', {}, 'Email'), el('dd', {}, c.email)] : null,
        c.address ? [el('dt', {}, 'Địa chỉ'), el('dd', {}, c.address)] : null,
        el('dt', {}, 'Nguyện vọng'), el('dd', {}, el('ol', { class: 'mb-0' }, wishes.map((w) => el('li', {}, wishLabel(w)))))),
      el('p', { class: 'small' }, el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'goto', 'data-step': '0' }, 'Sửa thông tin'), ' ',
        el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'goto', 'data-step': '1' }, 'Sửa nguyện vọng')),
      otpBlock(),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'consent', checked: state.consent }),
        el('span', {}, 'Tôi đồng ý để Nhà trường dùng thông tin trên để liên hệ xét tuyển và hỗ trợ tuyển sinh.', req())),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', 'data-action': 'back' }, 'Quay lại'), el('button', { type: 'submit', class: 'btn btn--tag' }, 'Gửi đăng ký')));
    box.consent.addEventListener('change', () => { state.consent = box.consent.checked; });
    root.replaceChildren(box);
    tickWait();
  }

  function done(r) {
    try { localStorage.removeItem(DRAFT_KEY); localStorage.setItem('hht.lastRegistration', r.code); } catch { /* bỏ qua */ }
    root.replaceChildren(el('div', { class: 'panel' },
      el('p', { class: 'mb-0' }, r.updated ? 'Đã cập nhật đăng ký của em' : 'Đã gửi đăng ký xét tuyển'),
      el('p', { class: 'ticket-code' }, r.code),
      el('p', {}, r.updated ? 'Số điện thoại này đã có đăng ký đang chờ xử lý, nên Nhà trường cập nhật vào đăng ký cũ (không tạo bản trùng).' : 'Em hãy lưu lại mã đăng ký này (chụp màn hình).'),
      el('h3', {}, 'Nguyện vọng đã gửi'), el('ol', {}, r.wishes.map((w) => el('li', {}, `${w.majorName}${w.levelName ? ` – ${w.levelName}` : ''}`))),
      el('h3', {}, 'Tiếp theo'),
      el('ol', {}, el('li', {}, 'Cán bộ Trung tâm Tuyển sinh gọi điện xác nhận trong giờ hành chính.'),
        el('li', {}, 'Em chuẩn bị hồ sơ theo danh mục và đặt lịch mang hồ sơ gốc tới Trường.')),
      el('div', { class: 'btn-row' },
        el('a', { class: 'btn btn--primary', href: `/dat-lich.html?major=${encodeURIComponent(r.wishes[0]?.majorCode || '')}` }, 'Đặt lịch nộp hồ sơ'),
        el('a', { class: 'btn', href: '/ho-so.html' }, 'Xem hồ sơ cần chuẩn bị'))));
  }

  function render() {
    stepper();
    if (state.step === 0) step1(); else if (state.step === 1) step2(); else step3();
    window.scrollTo({ top: $('#stepper').getBoundingClientRect().top + window.scrollY - 90, behavior: 'smooth' });
  }

  actionDelegate.register({
    step1(form) {
      Object.assign(state.contact, Object.fromEntries(new FormData(form)));
      const c = state.contact;
      c.fullName = c.fullName.trim(); c.email = c.email.trim(); c.address = c.address.trim();
      const miss = [!c.fullName && 'họ tên', !c.phone.trim() && 'số điện thoại'].filter(Boolean);
      if (miss.length) { toast(`Vui lòng nhập ${miss.join(', ')}`, 'error'); return; }
      if (!phoneOk(c.phone)) { toast('Số điện thoại chưa đúng (10 số, bắt đầu bằng 0)', 'error'); form.phone.focus(); return; }
      if (c.email && !form.email.checkValidity()) { toast('Email chưa đúng định dạng', 'error'); form.email.focus(); return; }
      saveDraft(); state.step = 1; render();
    },
    step2() {
      const w = state.wishes;
      if (!w[0].majorCode) { toast('Chọn ngành cho nguyện vọng 1', 'error'); return; }
      const bad = w.findIndex((x) => x.majorCode && !x.level && majorOf(x.majorCode)?.levels.length);
      if (bad >= 0) { toast(`Chọn hệ đào tạo cho nguyện vọng ${bad + 1}`, 'error'); return; }
      state.wishes = w.filter((x) => x.majorCode);
      saveDraft(); state.step = 2; render();
    },
    'wish-add': () => { if (state.wishes.length < MAX) { state.wishes.push({ majorCode: '', level: '' }); step2(); } },
    'wish-remove': (b) => { state.wishes.splice(Number(b.dataset.i), 1); saveDraft(); step2(); },
    back: () => { state.step -= 1; render(); },
    goto: (b) => { state.step = Number(b.dataset.step); render(); },
    async 'otp-send'(b) {
      const phone = normPhone(state.contact.phone);
      b.disabled = true;
      try {
        const r = await apiClient.post('/api/appointments/otp/send', { phone });
        state.otp = { phone, token: null, sentAt: Date.now(), wait: r.resendAfterSeconds || 60, demo: r.demoCode || null, channel: r.channel || null };
        toast(r.demoCode ? `Chế độ chạy thử – mã OTP: ${r.demoCode}` : r.channel === 'ZALO' ? 'Đã gửi mã qua Zalo – mở Zalo để xem' : 'Đã gửi mã OTP qua tin nhắn', 'ok');
        refreshOtp(); $('#otp-code')?.focus();
      } catch (e) {
        toast(e.message, 'error'); b.disabled = false;
        if (e.details?.retryAfter) { state.otp.sentAt = Date.now(); state.otp.wait = e.details.retryAfter; tickWait(); }
      }
    },
    async 'otp-verify'() {
      const code = ($('#otp-code')?.value || '').trim();
      if (!/^\d{6}$/.test(code)) { toast('Mã OTP gồm 6 chữ số', 'error'); return; }
      try {
        const r = await apiClient.post('/api/appointments/otp/verify', { phone: state.otp.phone, code });
        state.otp.token = r.otpToken; state.otp.demo = null;
        toast('Đã xác thực số điện thoại', 'ok'); refreshOtp();
      } catch (e) { toast(e.message, 'error'); }
    },
    async submit(form) {
      const phone = normPhone(state.contact.phone);
      if (!form.consent.checked) { toast('Vui lòng tích ô đồng ý dùng thông tin liên hệ', 'error'); return; }
      const verified = state.otp.token && state.otp.phone === phone;
      if (otpOn() && !verified) { toast('Vui lòng xác thực số điện thoại bằng mã OTP trước khi gửi', 'error'); $('#otp-send')?.focus(); return; }
      const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
      try {
        const r = await apiClient.post('/api/registrations', {
          fullName: state.contact.fullName, phone, email: state.contact.email || null, address: state.contact.address || null,
          wishes: state.wishes.map((w) => ({ majorCode: w.majorCode, level: w.level || null })),
          consent: true, otpToken: verified ? state.otp.token : null,
        });
        state.step = 3; stepper(); done(r); toast('Đã gửi đăng ký', 'ok');
      } catch (e) {
        btn.disabled = false; toast(e.message, 'error');
        if (e.code === 'OTP_INVALID') { state.otp.token = null; refreshOtp(); }
      }
    },
  });

  (async () => {
    try {
      const [meta, list] = await Promise.all([hht.meta(), apiClient.get('/api/handbook/majors')]);
      cfg = meta.config || {};
      levels = meta.levelList || [];
      majors = list.majors || [];
      loadDraft();
      const pre = params().get('major');
      if (pre && majorOf(pre) && !state.wishes.some((w) => w.majorCode === pre)) {
        const m = majorOf(pre);
        const first = { majorCode: pre, level: m.levels.length === 1 ? m.levels[0] : '' };
        state.wishes = state.wishes[0]?.majorCode ? [first, ...state.wishes].slice(0, MAX) : [first];
      }
      state.wishes = state.wishes.filter((w) => !w.majorCode || majorOf(w.majorCode));
      if (!state.wishes.length) state.wishes = [{ majorCode: '', level: '' }];
      stepper(); step1();
      if (cfg.OFFICIAL_REGISTER_URL) {
        root.after(el('p', { class: 'small muted mt-m' }, 'Em cũng có thể đăng ký trên ', el('a', { href: cfg.OFFICIAL_REGISTER_URL, rel: 'noopener', target: '_blank' }, 'cổng tuyển sinh chính thức của Trường'), '.'));
      }
    } catch (e) { root.replaceChildren(el('p', { class: 'note note--stop' }, e.message)); }
  })();
})();
