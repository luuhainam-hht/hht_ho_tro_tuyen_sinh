(function () {
  'use strict';
  const { fmtDate, weekday, params } = hht;
  const state = {
    // Không đoán đối tượng: vào thẳng trang phải tự chọn; đi từ trang Hồ sơ thì mang theo đối tượng đã chọn ở đó.
    step: 0, audience: params().get('audience') || null, fromChecklist: params().get('from') === 'ho-so', majorCode: params().get('major') || '', items: [], confirmed: new Set(), days: [], day: null, slotId: null,
    majors: [], contact: {}, otp: { phone: null, token: null, sentAt: 0, wait: 60, demo: null, channel: null },
  };
  let cfg = {};
  const root = $('#booking');

  function stepper() {
    $$('#stepper li').forEach((li, i) => {
      li.classList.toggle('done', i < state.step);
      if (i === state.step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  }

  const STORE_KEY = 'hht.checklist';   // dùng chung với trang Hồ sơ: tick ở đâu cũng được giữ ở bên kia
  const requireComplete = () => cfg.APPOINTMENT_REQUIRE_COMPLETE !== false;

  async function loadChecklist() {
    if (!state.audience) { state.items = []; return; }
    const res = await apiClient.post('/api/appointments/checklist/evaluate', { audience: state.audience, confirmedDocCodes: [] });
    state.items = res.items;
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '{}')[state.audience] || [];
      if (!state.confirmed.size) saved.forEach((c) => state.confirmed.add(c));
    } catch { /* bỏ qua */ }
    // Bỏ mã không còn trong danh mục (Phòng Tuyển sinh vừa xóa/đổi giấy tờ).
    const valid = new Set(state.items.map((i) => i.code));
    [...state.confirmed].forEach((c) => { if (!valid.has(c)) state.confirmed.delete(c); });
  }

  function saveChecked() {
    if (!state.audience) return;
    try {
      const all = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      all[state.audience] = [...state.confirmed];
      localStorage.setItem(STORE_KEY, JSON.stringify(all));
    } catch { /* chế độ riêng tư */ }
  }

  /** Điều kiện qua bước 1: đã chọn đối tượng, đã tick giấy tờ và đủ mọi giấy bắt buộc. */
  function docStatus() {
    const mandatory = state.items.filter((i) => i.is_mandatory);
    const missing = mandatory.filter((i) => !state.confirmed.has(i.code));
    let reason = null;
    if (!state.audience) reason = 'Chọn đối tượng nộp hồ sơ';
    else if (requireComplete() && state.items.length && !state.confirmed.size) reason = 'Đánh dấu các giấy tờ bạn đã chuẩn bị';
    else if (requireComplete() && missing.length) reason = `Còn thiếu ${missing.length} giấy bắt buộc`;
    return { mandatory, missing, ok: !reason, reason };
  }

  function renderDocStatus() {
    const box = $('#doc-status');
    if (!box) return;
    const s = docStatus();
    const have = s.mandatory.length - s.missing.length;
    // CSP chặn thuộc tính style nội tuyến -> đặt độ rộng qua CSSOM.
    const bar = el('span');
    if (s.mandatory.length) bar.style.width = `${(have / s.mandatory.length) * 100}%`;
    box.replaceChildren(
      state.audience && s.mandatory.length ? el('div', { class: 'progress', 'aria-hidden': 'true' }, bar) : null,
      state.audience ? el('p', { class: 'small mt-xs mb-0' }, `Đã có ${have}/${s.mandatory.length} giấy bắt buộc`) : null,
      s.ok ? (state.audience ? el('p', { class: 'badge badge--go' }, s.missing.length ? 'Có thể tiếp tục – giấy còn thiếu sẽ ghi trên phiếu hẹn' : 'Đã đủ giấy tờ bắt buộc') : null)
        : el('p', { class: 'small mb-0 text-stop' }, `${s.reason} để chọn ngày giờ.`,
          s.missing.length && state.confirmed.size ? el('span', {}, ' Còn thiếu: ', s.missing.map((m) => m.title).join(', '), '.') : null));
    const next = $('#to-step2');
    if (next) { next.classList.toggle('is-locked', !s.ok); next.setAttribute('aria-disabled', String(!s.ok)); }
  }

  /** Bấm "Chọn ngày giờ" khi chưa đủ điều kiện: báo lý do, tô đỏ giấy còn thiếu, cuộn tới chỗ cần làm. */
  function blockStep1(s) {
    toast(s.reason + (s.missing.length && state.confirmed.size ? `: ${s.missing.map((m) => m.title).join(', ')}` : ''), 'error');
    if (!state.audience) { $('.choice-grid .choice')?.focus(); $('fieldset')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    $$('#docs .doc').forEach((d) => d.classList.toggle('doc--missing', s.missing.some((m) => m.code === $('input', d).value) || (!state.confirmed.size && !s.missing.length)));
    const first = $$('#docs .doc.doc--missing')[0] || $('#docs .doc');
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('input', first)?.focus({ preventScroll: true });
  }

  async function step1() {
    const meta = await hht.meta();
    cfg = meta.config || {};
    await loadChecklist();
    const majors = (await apiClient.get('/api/handbook/majors')).majors;
    state.majors = majors;
    const label = (m) => {
      const q = m.quota_status;
      const fee = m.tuition_per_month_min ? ` · học phí từ ${hht.money(m.tuition_per_month_min)}/tháng` : '';
      return `${m.name}${q?.status === 'FULL' ? ' — ĐÃ ĐỦ CHỈ TIÊU' : q?.status === 'WARN' ? ` — chỉ còn ${q.remaining} suất` : ''}${fee}`;
    };
    root.replaceChildren(el('div', { class: 'form' },
      el('fieldset', {}, el('legend', {}, 'Bạn nộp hồ sơ theo đối tượng nào?'),
        el('div', { class: 'choice-grid' }, Object.entries(meta.audiences).map(([k, v]) => el('button', { type: 'button', class: 'choice', 'data-action': 'audience', 'data-value': k, 'aria-pressed': String(k === state.audience) }, v)))),
      el('label', {}, 'Ngành dự định đăng ký (không bắt buộc)',
        el('select', { id: 'major' }, el('option', { value: '' }, 'Chưa chọn'), majors.map((m) => el('option', { value: m.code, selected: m.code === state.majorCode, disabled: m.quota_status?.status === 'FULL' }, label(m))))),
      el('div', { id: 'major-quota' }),
      el('fieldset', {}, el('legend', {}, 'Giấy tờ bạn đã chuẩn bị'),
        !state.audience ? el('p', { class: 'note small mb-0' }, 'Chọn đối tượng ở trên để hiện danh mục giấy tờ cần chuẩn bị.')
          : state.fromChecklist && state.confirmed.size ? el('p', { class: 'note small' }, 'Đã lấy các giấy tờ bạn đánh dấu ở trang Hồ sơ. Kiểm tra lại rồi bấm "Chọn ngày giờ".') : null,
        el('ul', { class: 'doc-list', id: 'docs' }, state.items.map((i) => el('li', {}, el('label', { class: 'doc' },
          el('input', { type: 'checkbox', value: i.code, checked: state.confirmed.has(i.code) }),
          el('span', {}, el('strong', {}, i.title, ' ', el('span', { class: `badge ${i.is_mandatory ? 'badge--stop' : ''}` }, i.is_mandatory ? 'Bắt buộc' : 'Nếu thuộc diện')), el('span', { class: 'small' }, i.detail))))))),
      el('div', { id: 'doc-status', class: 'doc-status', 'aria-live': 'polite' }),
      requireComplete() ? null : el('p', { class: 'small muted' }, 'Chưa đủ giấy vẫn đặt lịch được; danh sách còn thiếu sẽ hiện trên phiếu hẹn để bạn chuẩn bị.'),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', id: 'to-step2', 'data-action': 'next' }, 'Chọn ngày giờ'))));
    $('#docs').addEventListener('change', (e) => {
      if (e.target.checked) state.confirmed.add(e.target.value); else state.confirmed.delete(e.target.value);
      e.target.closest('.doc')?.classList.remove('doc--missing');
      saveChecked();
      renderDocStatus();
    });
    renderDocStatus();
    const showQuota = () => {
      const m = state.majors.find((x) => x.code === state.majorCode);
      const q = m?.quota_status;
      $('#major-quota').replaceChildren(q?.status === 'WARN' ? el('div', { class: 'warn-box' }, el('strong', {}, `Ngành ${m.name} chỉ còn ${q.remaining} suất nhận hồ sơ.`), ' Hãy hoàn tất đặt lịch sớm để giữ chỗ.')
        : q?.status === 'FULL' ? el('div', { class: 'full-box' }, `Ngành ${m.name} đã đủ chỉ tiêu. Vui lòng chọn ngành khác hoặc gọi hotline.`) : null);
    };
    $('#major').addEventListener('change', (e) => { state.majorCode = e.target.value; showQuota(); });
    if (state.majors.find((x) => x.code === state.majorCode)?.quota_status?.status === 'FULL') state.majorCode = '';
    showQuota();
  }

  async function step2() {
    const res = await apiClient.get('/api/appointments/slots');
    state.days = res.days;
    if (!state.days.length) {
      root.replaceChildren(el('div', { class: 'note' }, 'Hiện chưa có khung giờ trống trong 14 ngày tới. Vui lòng quay lại sau hoặc gọi hotline.'),
        el('div', { class: 'btn-row mt-m' }, el('button', { class: 'btn', 'data-action': 'back' }, 'Quay lại')));
      return;
    }
    if (!state.day || !state.days.find((d) => d.date === state.day)) state.day = state.days[0].date;
    const day = state.days.find((d) => d.date === state.day);
    const dayClass = (d) => `choice ${d.full ? 'choice--full' : d.warn ? 'choice--warn' : ''}`;
    const dayNote = (d) => (d.full ? 'Đã đủ hồ sơ' : d.warn ? `Sắp đầy – còn ${d.remaining} chỗ` : `Còn ${d.remaining} chỗ`);
    root.replaceChildren(el('div', { class: 'form' },
      el('fieldset', {}, el('legend', {}, 'Chọn ngày'),
        el('div', { class: 'choice-grid' }, state.days.map((d) => el('button', { type: 'button', class: dayClass(d), 'data-action': 'day', 'data-value': d.date, 'aria-pressed': String(d.date === state.day), disabled: d.full },
          `${weekday(d.date)}, ${fmtDate(d.date)}`, el('small', {}, dayNote(d)))))),
      day.warn ? el('div', { class: 'warn-box' }, el('strong', {}, `Ngày ${fmtDate(day.date)} sắp đủ hồ sơ: chỉ còn ${day.remaining} chỗ.`), day.dailyLimit ? ` Nhà trường nhận tối đa ${day.dailyLimit} hồ sơ/ngày.` : '') : null,
      el('fieldset', {}, el('legend', {}, `Khung giờ ngày ${fmtDate(day.date)}`),
        el('div', { class: 'choice-grid' }, day.slots.map((s) => el('button', { type: 'button', class: `choice ${s.remaining > 0 && s.remaining <= 3 ? 'choice--warn' : ''}`, 'data-action': 'slot', 'data-value': s.id, 'aria-pressed': String(Number(s.id) === state.slotId), disabled: s.remaining <= 0 },
          `${s.start_time} – ${s.end_time}`, el('small', {}, s.remaining > 0 ? `Còn ${s.remaining} chỗ` : 'Hết chỗ'))))),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn', 'data-action': 'back' }, 'Quay lại'), el('button', { class: 'btn btn--primary', 'data-action': 'next', disabled: !state.slotId }, 'Tiếp tục'))));
  }

  const otpOn = () => cfg.OTP_REQUIRED !== false;
  const requireContact = () => cfg.APPOINTMENT_REQUIRE_CONTACT !== false;
  const emailReq = () => requireContact() && cfg.APPOINTMENT_REQUIRE_EMAIL === true;
  const normPhone = (v) => String(v || '').replace(/[\s.-]/g, '').replace(/^\+84/, '0');
  const phoneOk = (v) => /^0\d{9}$/.test(normPhone(v));

  /** Ô xác thực OTP: Gửi mã -> nhập 6 số -> Xác thực (đổi số điện thoại thì phải xác thực lại). */
  function otpBlock() {
    const verified = state.otp.token && state.otp.phone === normPhone(state.contact.contactPhone);
    if (!otpOn()) return null;
    if (verified) return el('div', { class: 'otp-box otp-box--ok', id: 'otp-box' }, el('strong', {}, '✓ Số điện thoại đã được xác thực'), el('span', { class: 'small muted' }, ` (${state.otp.phone})`));
    const sent = state.otp.phone && state.otp.phone === normPhone(state.contact.contactPhone);
    return el('div', { class: 'otp-box', id: 'otp-box' },
      el('p', { class: 'small mb-0' }, el('strong', {}, 'Xác thực số điện thoại: '), sent ? (state.otp.channel === 'ZALO' ? `mã 6 số đã gửi qua Zalo tới ${state.otp.phone} – mở Zalo để xem tin của Trường.` : state.otp.channel === 'SMS' ? `mã 6 số đã gửi bằng tin nhắn SMS tới ${state.otp.phone}.` : `mã 6 số đã tạo cho ${state.otp.phone}.`) : 'chọn kênh nhận mã rồi bấm "Gửi mã OTP".'),
      hht.otpChannel.picker(cfg.OTP_MODE),
      state.otp.demo && sent ? el('p', { class: 'note small mb-0' }, 'Chế độ chạy thử (chưa kết nối nhà mạng SMS) – mã của bạn: ', el('strong', {}, state.otp.demo)) : null,
      el('div', { class: 'otp-row' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'otp-send', id: 'otp-send' }, sent ? 'Gửi lại mã' : 'Gửi mã OTP'),
        sent ? el('input', { id: 'otp-code', inputmode: 'numeric', maxlength: '6', placeholder: 'Nhập 6 số', autocomplete: 'one-time-code', 'aria-label': 'Mã OTP' }) : null,
        sent ? el('button', { type: 'button', class: 'btn btn--sm btn--primary', 'data-action': 'otp-verify' }, 'Xác thực') : null),
      el('span', { class: 'hint', id: 'otp-wait' }));
  }
  function refreshOtp() { const box = $('#otp-box'); const n = otpBlock(); if (box && n) box.replaceWith(n); else if (box && !n) box.remove(); tickWait(); }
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

  function step3() {
    const day = state.days.find((d) => d.date === state.day);
    const slot = day?.slots.find((s) => Number(s.id) === state.slotId);
    const c = state.contact;
    const req = requireContact();
    const star = () => (req ? el('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null);
    const form = el('form', { class: 'form', 'data-action': 'submit', noValidate: true },
      el('p', { class: 'note' }, `Lịch đã chọn: ${weekday(state.day)}, ${fmtDate(state.day)}, ${slot?.start_time} – ${slot?.end_time}.`),
      el('p', { class: 'small muted mb-0' }, req ? 'Các ô có dấu * là bắt buộc. Thông tin dùng để nhắc lịch, xác nhận hồ sơ và giúp bạn lấy lại mã hẹn.' : 'Thông tin liên hệ không bắt buộc, chỉ dùng để nhắc lịch và giúp bạn lấy lại mã hẹn.'),
      el('div', { class: 'form-grid' },
        el('label', {}, el('span', {}, 'Họ và tên', star()), el('input', { name: 'contactName', maxlength: '100', autocomplete: 'name', required: req, value: c.contactName || '' })),
        el('label', {}, el('span', {}, 'Số điện thoại', star()), el('input', { name: 'contactPhone', inputmode: 'tel', maxlength: '15', autocomplete: 'tel', required: req, value: c.contactPhone || '', placeholder: '09xxxxxxxx' })),
        el('label', {}, el('span', {}, 'Email', emailReq() ? star() : el('span', { class: 'hint' }, ' (không bắt buộc)')), el('input', { name: 'contactEmail', type: 'email', maxlength: '254', autocomplete: 'email', required: emailReq(), value: c.contactEmail || '' }))),
      otpBlock(),
      el('label', {}, el('span', {}, 'Địa chỉ thường trú ', el('span', { class: 'hint' }, '(không bắt buộc)')),
        el('input', { name: 'contactAddress', maxlength: '300', autocomplete: 'street-address', value: c.contactAddress || '', placeholder: 'Số nhà, thôn/xóm, xã/phường, tỉnh/thành phố' })),
      hht.scoreField('academicScore', c.academicScore),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'consent', checked: Boolean(c.consent) }),
        el('span', {}, 'Tôi đồng ý để Nhà trường dùng thông tin liên hệ trên để nhắc lịch hẹn và hỗ trợ tuyển sinh.', star())),
      el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', 'data-action': 'back' }, 'Quay lại'), el('button', { type: 'submit', class: 'btn btn--tag' }, 'Xác nhận đặt lịch')));
    form.addEventListener('input', (e) => {
      const f = Object.fromEntries(new FormData(form));
      const phoneChanged = e.target.name === 'contactPhone' && normPhone(f.contactPhone) !== normPhone(state.contact.contactPhone);
      Object.assign(state.contact, f, { consent: form.consent.checked });
      if (phoneChanged) refreshOtp();
    });
    root.replaceChildren(form);
    tickWait();
  }

  function step4(a) {
    try { localStorage.setItem('hht.lastAppointment', a.code); } catch { /* bỏ qua */ }
    const missing = a.checklist?.missingMandatory || [];
    root.replaceChildren(el('div', { class: 'ticket ticket--qr' },
      el('div', { class: 'ticket-info' },
        el('p', { class: 'mb-0' }, 'Mã hẹn của bạn'),
        el('p', { class: 'ticket-code' }, a.code),
        el('p', { class: 'lede' }, `${weekday(a.date)}, ${fmtDate(a.date)} · ${a.startTime} – ${a.endTime}`),
        el('p', {}, a.address),
        el('p', { class: 'small muted' }, 'Đây không phải số thứ tự. Đến trong khung giờ, xuất trình mã hẹn hoặc mã QR tại bàn tiếp nhận. Hãy chụp màn hình hoặc bấm "Tải ảnh QR" để lưu lại.')),
      hhtQr.ticketQr(a)),
    missing.length ? el('div', { class: 'note note--stop mt-m' }, el('strong', {}, 'Giấy tờ bắt buộc còn thiếu:'), el('ul', {}, missing.map((m) => el('li', {}, m.title)))) : el('p', { class: 'note mt-m' }, 'Bạn đã khai đủ giấy tờ bắt buộc. Nhớ mang theo bản gốc để đối chiếu.'),
    el('div', { class: 'btn-row mt-m no-print' },
      el('a', { class: 'btn btn--primary', href: `/api/appointments/${a.code}/ics`, download: `lich-hen-${a.code}.ics` }, 'Thêm vào lịch điện thoại'),
      el('button', { class: 'btn', 'data-action': 'print' }, 'In phiếu hẹn'),
      el('a', { class: 'btn', href: `/hen.html?code=${a.code}` }, 'Tra cứu, đổi hoặc hủy lịch')));
  }

  async function render() {
    stepper();
    try {
      if (state.step === 0) await step1();
      else if (state.step === 1) await step2();
      else if (state.step === 2) step3();
    } catch (e) { toast(e.message, 'error'); }
  }

  actionDelegate.register({
    audience: async (b) => { state.audience = b.dataset.value; state.confirmed.clear(); await render(); },
    day: (b) => { state.day = b.dataset.value; state.slotId = null; return render(); },
    slot: (b) => { state.slotId = Number(b.dataset.value); return render(); },
    next: () => {
      if (state.step === 0) { const s = docStatus(); if (!s.ok) { blockStep1(s); return undefined; } }
      if (state.step === 1 && !state.slotId) { toast('Chọn khung giờ trước khi tiếp tục', 'error'); return undefined; }
      state.step += 1; return render();
    },
    back: () => { state.step -= 1; return render(); },
    async 'otp-send'(b) {
      const phone = normPhone(state.contact.contactPhone);
      if (!phoneOk(phone)) { toast('Số điện thoại chưa đúng (10 số, bắt đầu bằng 0)', 'error'); $('input[name="contactPhone"]')?.focus(); return; }
      b.disabled = true;
      try {
        const r = await apiClient.post('/api/appointments/otp/send', { phone, channel: hht.otpChannel.get(cfg.OTP_MODE) });
        state.otp = { phone, token: null, sentAt: Date.now(), wait: r.resendAfterSeconds || 60, demo: r.demoCode || null, channel: r.channel || null };
        toast(r.demoCode ? `Chế độ chạy thử (giả lập ${r.requested === 'SMS' ? 'SMS' : 'Zalo'}) – mã OTP: ${r.demoCode}` : r.channel === 'ZALO' ? 'Đã gửi mã qua Zalo – mở Zalo để xem' : 'Đã gửi mã OTP qua tin nhắn', 'ok');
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
      const f = Object.fromEntries(new FormData(form));
      const consent = form.consent.checked;
      if (requireContact()) {
        const miss = [!f.contactName?.trim() && 'họ tên', !f.contactPhone?.trim() && 'số điện thoại', emailReq() && !f.contactEmail?.trim() && 'email'].filter(Boolean);
        if (miss.length) { toast(`Vui lòng nhập ${miss.join(', ')}`, 'error'); return; }
        if (!consent) { toast('Vui lòng tích ô đồng ý dùng thông tin liên hệ', 'error'); return; }
      }
      if (f.contactPhone && !phoneOk(f.contactPhone)) { toast('Số điện thoại chưa đúng (10 số, bắt đầu bằng 0)', 'error'); return; }
      if (f.contactEmail && !form.contactEmail.checkValidity()) { toast('Email chưa đúng định dạng', 'error'); return; }
      const academicScore = hht.readScore(f.academicScore);
      if (Number.isNaN(academicScore)) { toast('Điểm học tập nhập từ 0 đến 10 (ví dụ 7.5), hoặc để trống', 'error'); form.academicScore.focus(); return; }
      const verified = state.otp.token && state.otp.phone === normPhone(f.contactPhone);
      if (otpOn() && f.contactPhone && !verified) { toast('Vui lòng xác thực số điện thoại bằng mã OTP trước khi đặt lịch', 'error'); $('#otp-send')?.focus(); return; }
      try {
        const a = await apiClient.post('/api/appointments', {
          audience: state.audience, majorCode: state.majorCode || null, slotId: state.slotId, confirmedDocCodes: [...state.confirmed],
          contactName: f.contactName?.trim() || null, contactPhone: f.contactPhone ? normPhone(f.contactPhone) : null, contactEmail: f.contactEmail?.trim() || null,
          contactAddress: f.contactAddress?.trim() || null, academicScore, consent, otpToken: verified ? state.otp.token : null,
        });
        state.step = 3;
        stepper();
        step4(a);
        toast('Đã đặt lịch', 'ok');
      } catch (e) {
        toast(e.message, 'error');
        if (e.code === 'OTP_INVALID') { state.otp.token = null; refreshOtp(); }
        if (e.code === 'QUOTA_FULL') { state.step = 0; state.majorCode = ''; render(); }
        if (e.code === 'CHECKLIST_INCOMPLETE') { state.step = 0; render(); }   // danh mục vừa đổi: quay lại bước giấy tờ
        if (e.status === 409 && /hết chỗ|đã đóng|quá sát|đủ .* hồ sơ/.test(e.message)) { state.step = 1; state.slotId = null; render(); }
      }
    },
  });
  render();
})();
