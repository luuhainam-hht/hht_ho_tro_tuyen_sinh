(function () {
  'use strict';
  const STORE_KEY = 'hht.checklist';
  let audience = null;
  let items = [];
  let requireComplete = true;   // tham số APPOINTMENT_REQUIRE_COMPLETE (Phòng Tuyển sinh bật/tắt ở tab Lịch hẹn)

  const load = () => { try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; } };
  const save = (s) => { try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* chế độ riêng tư */ } };

  function render() {
    const state = load();
    const checked = new Set(state[audience] || []);
    $('#doc-list').replaceChildren(...items.map((i) => el('li', {}, el('label', { class: 'doc' },
      el('input', { type: 'checkbox', value: i.code, checked: checked.has(i.code) }),
      el('span', {},
        el('strong', {}, i.title, ' ', el('span', { class: `badge ${i.is_mandatory ? 'badge--stop' : ''}` }, i.is_mandatory ? 'Bắt buộc' : 'Nếu thuộc diện')),
        el('span', { class: 'small' }, i.detail),
        // Không lặp "Bản sao công chứng · Bản sao công chứng" khi nội dung trùng loại bản.
        i.copyTypeLabel && (i.copyTypeLabel !== i.detail || i.quantity > 1)
          ? el('span', { class: 'small muted' }, ` · ${i.copyTypeLabel}${i.quantity > 1 ? `, ${i.quantity} bản` : ''}`) : null)))));
    update();
  }

  function update() {
    const codes = $$('#doc-list input:checked').map((x) => x.value);
    const state = load();
    state[audience] = codes;
    save(state);
    const mandatory = items.filter((i) => i.is_mandatory);
    const have = mandatory.filter((i) => codes.includes(i.code)).length;
    $('#progress-bar').style.width = `${mandatory.length ? (have / mandatory.length) * 100 : 0}%`;
    $('#progress-text').textContent = `Đã có ${have}/${mandatory.length} giấy bắt buộc`;
    const missing = mandatory.filter((i) => !codes.includes(i.code));
    $('#missing').replaceChildren(...(missing.length
      ? [el('p', { class: 'mb-0' }, 'Còn thiếu:'), el('ul', {}, missing.map((m) => el('li', {}, m.title)))]
      : [el('p', { class: 'badge badge--go' }, 'Đã đủ giấy tờ bắt buộc')]));
    // Đủ giấy bắt buộc mới mở nút Đặt lịch; bấm khi chưa đủ -> chỉ ra giấy còn thiếu.
    const ready = !requireComplete || (missing.length === 0 && (codes.length > 0 || items.length === 0));
    const btn = $('#to-booking');
    btn.classList.toggle('is-locked', !ready);
    btn.setAttribute('aria-disabled', String(!ready));
    $('#booking-hint').textContent = ready
      ? 'Bấm để chuyển sang đặt lịch – giấy tờ bạn đã đánh dấu được giữ nguyên.'
      : (codes.length === 0 ? 'Đánh dấu các giấy tờ bạn đã có để mở nút Đặt lịch.' : `Cần đánh dấu đủ ${mandatory.length} giấy bắt buộc mới đặt lịch được (còn thiếu ${missing.length}).`);
    $$('#doc-list .doc').forEach((d) => d.classList.remove('doc--missing'));
  }

  function toBooking() {
    const codes = $$('#doc-list input:checked').map((x) => x.value);
    const missing = items.filter((i) => i.is_mandatory && !codes.includes(i.code));
    if (requireComplete && (missing.length || (!codes.length && items.length))) {
      // Tô đỏ giấy còn thiếu và cuộn tới giấy đầu tiên.
      $$('#doc-list .doc').forEach((d) => d.classList.toggle('doc--missing', missing.some((m) => m.code === $('input', d).value)));
      const first = $$('#doc-list .doc.doc--missing')[0] || $('#doc-list .doc');
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('input', first)?.focus({ preventScroll: true });
      toast(missing.length ? `Còn thiếu ${missing.length} giấy bắt buộc: ${missing.map((m) => m.title).join(', ')}` : 'Bạn chưa đánh dấu giấy tờ nào', 'error');
      return;
    }
    location.href = `/dat-lich.html?audience=${encodeURIComponent(audience)}&from=ho-so`;
  }

  async function pick(code) {
    audience = code;
    $$('#audiences .choice').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.audience === code)));
    const meta = await hht.meta();
    $('#checklist-title').textContent = `Hồ sơ: ${meta.audiences[code]}`;
    items = (await apiClient.get(`/api/handbook/checklist?audience=${code}`)).items;
    render();
  }

  async function init() {
    const meta = await hht.meta();
    requireComplete = meta.config?.APPOINTMENT_REQUIRE_COMPLETE !== false;
    const hint = { CHINH_QUY: 'Đã tốt nghiệp THPT hoặc THCS', HE_9_PLUS: 'Vào lớp 10 hệ 9+', BO_DOI: 'Có thẻ học nghề', LIEN_THONG: 'Học lên Cao đẳng', TRUNG_HOC_NGHE: 'Văn hóa THPT + học nghề' };
    $('#audiences').replaceChildren(...Object.entries(meta.audiences).map(([k, v]) => el('button', { type: 'button', class: 'choice', 'data-action': 'pick-audience', 'data-audience': k, 'aria-pressed': 'false' }, v, el('small', {}, hint[k]))));
    actionDelegate.register({ 'pick-audience': (b) => pick(b.dataset.audience), 'to-booking': toBooking });
    $('#doc-list').addEventListener('change', update);
    await pick(hht.params().get('audience') || 'CHINH_QUY');
  }
  init().catch((e) => toast(e.message, 'error'));
  // Kinh phí nhập học áp dụng chung (Phòng Tuyển sinh quản lý ở trang quản trị › Kinh phí nhập học).
  apiClient.get('/api/handbook/fees').then((fees) => {
    const box = hht.feeBox(fees, { title: 'Kinh phí nhập học (áp dụng chung)' });
    if (box) { $('#common-fees').replaceChildren(box, el('p', { class: 'small mt-s mb-0' }, 'Học phí và khoản riêng từng ngành xem ở ', el('a', { href: '/nganh.html' }, 'trang chi tiết ngành'), '.')); $('#common-fees').classList.remove('hidden'); }
  }).catch(() => {});
})();
