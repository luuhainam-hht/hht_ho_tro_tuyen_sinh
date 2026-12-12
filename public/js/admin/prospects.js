/**
 * Tab "Thí sinh tiềm năng": mọi người đã để lại số điện thoại, gom theo SĐT; lọc theo giai đoạn/tiềm năng/nguồn,
 * đổi giai đoạn + ghi chú + cán bộ phụ trách, xem lịch sử, xuất Excel, gửi Zalo hàng loạt cho người đã đồng ý.
 */
(function () {
  'use strict';

  const SOURCE = { direct: 'Vào thẳng', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
  const STAGE_CLS = { NEW: '', CONTACTED: 'badge--info', INTERESTED: 'badge--warn', REGISTERED: 'badge--go', ENROLLED: 'badge--go', LOST: 'badge--stop' };
  const picked = new Set();
  let staffList = null;

  const query = (root, extra = {}) => new URLSearchParams(Object.entries({
    stage: root.dataset.pStage || '', potential: root.dataset.pPot || '', source: root.dataset.pSrc || '', kind: root.dataset.pKind || '',
    q: root.dataset.pQ || '', sort: root.dataset.pSort || '', mine: root.dataset.pMine || '', consent: root.dataset.pConsent || '', page: root.dataset.pPage || '', ...extra,
  }).filter(([, x]) => x));

  async function staffOptions() {
    if (staffList) return staffList;
    try { staffList = (await apiClient.get('/api/admin/prospects/staff')).items || []; } catch { staffList = []; }
    return staffList;
  }

  admin.register({
    id: 'prospects', title: 'Thí sinh tiềm năng', perm: 'PROSPECT_MANAGE', events: ['REGISTRATION_CREATED', 'APPOINTMENT_BOOKED', 'EVENT_REGISTERED'],
    async render(root) {
      const data = await apiClient.get(`/api/admin/prospects?${query(root)}`);
      const pages = Math.max(1, Math.ceil(data.total / data.size));
      const sel = (name, cur, opts) => el('select', { name }, opts.map(([k, l]) => el('option', { value: k, selected: k === (cur || '') }, l)));
      const total = Object.values(data.counts).reduce((a, n) => a + n, 0);
      root.replaceChildren(
        el('p', { class: 'small muted' }, 'Mọi thí sinh đã để lại số điện thoại (đăng ký xét tuyển, đặt lịch, hỏi cán bộ, đăng ký sự kiện), gộp theo số điện thoại. Giai đoạn tự cập nhật theo dữ liệu cho tới khi cán bộ chọn tay.'),
        el('div', { class: 'kpis' }, el('button', { class: `kpi kpi--btn${!root.dataset.pStage ? ' is-on' : ''}`, 'data-action': 'p-stage', 'data-stage': '' }, el('span', {}, 'Tất cả'), el('strong', {}, String(total))),
          Object.entries(data.stages).map(([k, l]) => el('button', { class: `kpi kpi--btn${root.dataset.pStage === k ? ' is-on' : ''}`, 'data-action': 'p-stage', 'data-stage': k }, el('span', {}, l), el('strong', {}, String(data.counts[k] || 0))))),
        el('form', { class: 'toolbar', 'data-action': 'p-filter' },
          el('label', {}, 'Tiềm năng', sel('potential', root.dataset.pPot, [['', 'Tất cả'], ['HIGH', 'Cao (điểm cao)'], ['GOOD', 'Khá'], ['LOW', 'Cần tư vấn thêm'], ['NONE', 'Chưa khai điểm']])),
          el('label', {}, 'Đã làm', sel('kind', root.dataset.pKind, [['', 'Tất cả'], ['REG', 'Đăng ký xét tuyển'], ['APPT', 'Đặt lịch'], ['CONSULT', 'Hỏi cán bộ'], ['EVENT', 'Đăng ký sự kiện']])),
          el('label', {}, 'Nguồn', sel('source', root.dataset.pSrc, [['', 'Tất cả'], ...Object.entries(SOURCE)])),
          el('label', {}, 'Sắp xếp', sel('sort', root.dataset.pSort, [['recent', 'Mới nhất'], ['score', 'Điểm cao nhất'], ['touches', 'Liên hệ nhiều nhất']])),
          el('label', {}, 'Tìm', el('input', { name: 'q', value: root.dataset.pQ || '', placeholder: 'Tên, SĐT, ngành', maxlength: '100' })),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'mine', checked: root.dataset.pMine === '1' }), 'Chỉ người tôi phụ trách'),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'consent', checked: root.dataset.pConsent === '1' }), 'Đã đồng ý nhận liên hệ'),
          el('button', { type: 'submit', class: 'btn btn--sm' }, 'Lọc'),
          el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'p-export', 'data-format': 'xlsx' }, 'Xuất Excel'),
          el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'p-export', 'data-format': 'csv' }, 'Xuất CSV')),
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn btn--sm', 'data-action': 'p-manual', title: 'Chép tin cá nhân hóa rồi nhắn từ Zalo của cán bộ – không cần mẫu Zalo, không tốn phí' }, 'Nhắn tay qua Zalo (không tốn phí)'),
          admin.can('CAMPAIGN_SEND') ? el('button', { class: 'btn btn--sm btn--primary', 'data-action': 'p-campaign', id: 'p-campaign' }, `Gửi Zalo tự động cho ${picked.size} người đã chọn`) : null,
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'p-pick-page' }, 'Chọn cả trang (người đã đồng ý)'),
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'p-pick-clear' }, 'Bỏ chọn')),
        el('div', { id: 'p-manual' }),
        admin.table(['', 'Thí sinh', 'Tiềm năng', 'Ngành quan tâm', 'Đã làm', 'Giai đoạn', 'Phụ trách', ''].filter((x) => x !== null), data.items.map((x) => el('tr', {},
          el('td', {}, el('input', { type: 'checkbox', class: 'p-pick', 'data-phone': x.phone, checked: picked.has(x.phone), disabled: !x.consent, title: x.consent ? 'Chọn để nhắn Zalo' : 'Chưa đồng ý nhận liên hệ', 'aria-label': `Chọn ${x.name || x.phone}` })),
          el('td', {}, el('strong', {}, x.name || '–'),
            el('div', { class: 'small nowrap' }, el('a', { href: `tel:${x.phone}` }, x.phone), ' · ', el('a', { href: `https://zalo.me/${x.phone}`, target: '_blank', rel: 'noopener' }, 'Zalo')),
            x.email ? el('div', { class: 'tiny muted' }, x.email) : null,
            el('div', { class: 'tiny muted' }, `Nguồn: ${SOURCE[x.source] || x.source || 'Vào thẳng'} · gần nhất ${admin.dt(x.last_at)}`)),
          el('td', {}, admin.potential(x.score) || el('span', { class: 'muted small' }, 'Chưa khai điểm')),
          el('td', { class: 'small' }, x.major || el('span', { class: 'muted' }, '–')),
          el('td', { class: 'small' }, x.kindsLabel.join(', '), el('div', { class: 'tiny muted' }, `${x.touches} lần`)),
          el('td', {}, el('span', { class: `badge ${STAGE_CLS[x.stage] || ''}` }, data.stages[x.stage]), x.manual_stage ? null : el('div', { class: 'tiny muted' }, 'tự động')),
          el('td', { class: 'small' }, x.assigned_name || el('span', { class: 'muted' }, '—'), x.note ? el('div', { class: 'tiny muted' }, x.note.length > 80 ? `${x.note.slice(0, 80)}…` : x.note) : null),
          el('td', {}, el('button', { class: 'btn btn--sm', 'data-action': 'p-open', 'data-phone': x.phone }, 'Cập nhật')))), 'Chưa có thí sinh nào'),
        pages > 1 ? el('div', { class: 'btn-row mt-s' },
          el('button', { class: 'btn btn--sm', 'data-action': 'p-page', 'data-page': String(data.page - 1), disabled: data.page <= 1 }, '‹ Trước'),
          el('span', { class: 'small' }, `Trang ${data.page}/${pages} · ${data.total} thí sinh`),
          el('button', { class: 'btn btn--sm', 'data-action': 'p-page', 'data-page': String(data.page + 1), disabled: data.page >= pages }, 'Sau ›')) : el('p', { class: 'small muted' }, `${data.total} thí sinh`),
        el('div', { id: 'p-detail' }));
      root._pItems = data.items;
    },
  });

  // Ô chọn dùng sự kiện change (actionDelegate chặn mặc định của click -> ô không đổi trạng thái).
  document.addEventListener('change', (e) => {
    const c = e.target.closest?.('input.p-pick');
    if (!c) return;
    if (c.checked) picked.add(c.dataset.phone); else picked.delete(c.dataset.phone);
    refreshPickBtn();
  });
  function refreshPickBtn() { const b = $('#p-campaign'); if (b) b.textContent = `Gửi Zalo tự động cho ${picked.size} người đã chọn`; }

  actionDelegate.register({
    'p-stage'(b) { const root = $('#tab'); root.dataset.pStage = b.dataset.stage; root.dataset.pPage = ''; admin.reload(); },
    'p-filter'(f) {
      const root = $('#tab');
      Object.assign(root.dataset, { pPot: f.potential.value, pKind: f.kind.value, pSrc: f.source.value, pSort: f.sort.value, pQ: f.q.value.trim(), pMine: f.mine.checked ? '1' : '', pConsent: f.consent.checked ? '1' : '', pPage: '' });
      admin.reload();
    },
    'p-page'(b) { $('#tab').dataset.pPage = b.dataset.page; admin.reload(); },
    'p-manual'() {
      const root = $('#tab');
      const all = root._pItems || [];
      // Người đã chọn (kể cả ở trang khác nếu còn trong trang này), không chọn ai thì lấy cả trang – chỉ người đã đồng ý.
      const list = (picked.size ? all.filter((x) => picked.has(x.phone)) : all).filter((x) => x.consent);
      const box = $('#p-manual');
      if (!list.length) { toast('Chưa có thí sinh đã đồng ý nhận liên hệ trong danh sách', 'error'); return; }
      box.replaceChildren(el('section', { class: 'panel mt-m' }, el('h3', {}, `Nhắn tay qua Zalo – ${list.length} thí sinh`),
        admin.manualList({
          storeKey: 'prospect',
          intro: 'Bấm "Chép tin" rồi "Mở Zalo" để dán tin vào khung chat với thí sinh (dùng Zalo của cán bộ hoặc Zalo OA trên máy). Bấm "Đã nhắn" để chuyển thí sinh sang giai đoạn "Đã liên hệ".',
          template: 'Chào {name}, Trường Cao đẳng Công nghệ cao Hà Nội cảm ơn em đã quan tâm ngành {major}. Thầy/cô có thể tư vấn thêm cho em về học phí, học bổng và lịch nộp hồ sơ không ạ?',
          items: list.map((x) => ({ phone: x.phone, name: x.name, sub: `${x.major || 'Chưa chọn ngành'} · ${x.kindsLabel.join(', ')}`, vars: { name: x.name || 'em', major: x.major || 'tại Trường' } })),
          onDone: (it) => {
            const x = list.find((i) => i.phone === it.phone);
            return apiClient.put(`/api/admin/prospects/${encodeURIComponent(it.phone)}`, { stage: x.stage === 'NEW' ? 'CONTACTED' : x.stage });
          },
        }),
        el('div', { class: 'btn-row mt-s' }, el('button', { class: 'btn btn--sm', 'data-action': 'p-manual-close' }, 'Đóng'))));
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    'p-manual-close'() { $('#p-manual').replaceChildren(); admin.reload(); },
    'p-pick-page'() { $$('input.p-pick:not([disabled])').forEach((c) => { c.checked = true; picked.add(c.dataset.phone); }); refreshPickBtn(); },
    'p-pick-clear'() { picked.clear(); $$('input.p-pick').forEach((c) => { c.checked = false; }); refreshPickBtn(); },
    async 'p-campaign'(b) {
      if (!picked.size) { toast('Chọn thí sinh trước (chỉ người đã đồng ý nhận liên hệ)', 'error'); return; }
      if (!(await confirmDialog(`Gửi tin Zalo (mẫu đã duyệt ở Cấu hình › ZALO_ZNS_CAMPAIGN_TEMPLATE_ID) cho ${picked.size} thí sinh? Mỗi tin Zalo tính phí.`, { okText: 'Gửi' }))) return;
      b.disabled = true;
      try {
        const r = await apiClient.post('/api/admin/prospects/campaign', { phones: [...picked] });
        toast(`Đã gửi ${r.sent} tin${r.failed ? `, lỗi ${r.failed}` : ''}${r.skippedNoConsent ? `, bỏ qua ${r.skippedNoConsent} người chưa đồng ý` : ''}`, r.failed ? 'error' : 'ok');
        if (r.errors?.length) toast(r.errors[0], 'error');
        picked.clear(); refreshPickBtn();
      } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    async 'p-export'(b) {
      b.disabled = true;
      try { await admin.download(`/api/admin/prospects/export?${query($('#tab'), { format: b.dataset.format, page: '' })}`, `thi-sinh-tiem-nang.${b.dataset.format}`); toast('Đã xuất file', 'ok'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    async 'p-open'(b) {
      const root = $('#tab');
      const x = (root._pItems || []).find((i) => i.phone === b.dataset.phone);
      if (!x) return;
      const [tl, staff] = await Promise.all([apiClient.get(`/api/admin/prospects/${encodeURIComponent(x.phone)}/timeline`).catch(() => ({ items: [] })), staffOptions()]);
      const stages = { NEW: 'Mới quan tâm', CONTACTED: 'Đã liên hệ', INTERESTED: 'Đang cân nhắc', REGISTERED: 'Đã đăng ký / nộp hồ sơ', ENROLLED: 'Đã nhập học', LOST: 'Không theo nữa' };
      $('#p-detail').replaceChildren(el('form', { class: 'panel form mt-m', 'data-action': 'p-save', 'data-phone': x.phone },
        el('h3', {}, `${x.name || x.phone} · ${x.phone}`), admin.potential(x.score),
        el('div', { class: 'form-grid mt-s' },
          el('label', {}, 'Giai đoạn', el('select', { name: 'stage' }, Object.entries(stages).map(([k, l]) => el('option', { value: k, selected: k === x.stage }, l)))),
          el('label', {}, 'Cán bộ phụ trách', el('select', { name: 'assignedTo' }, el('option', { value: '' }, '— Chưa giao —'),
            staff.map((s) => el('option', { value: String(s.id), selected: Number(s.id) === Number(x.assigned_to) }, `${s.full_name}${s.role_label ? ` (${s.role_label})` : ''}`)))),
          el('label', {}, 'Ghi chú (chỉ cán bộ xem)', el('textarea', { name: 'note', rows: '2', maxlength: '2000' }, x.note || ''))),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, 'Lưu'),
          el('a', { class: 'btn btn--sm', href: `tel:${x.phone}` }, 'Gọi'), el('a', { class: 'btn btn--sm', href: `https://zalo.me/${x.phone}`, target: '_blank', rel: 'noopener' }, 'Nhắn Zalo')),
        el('h4', { class: 'mt-m' }, 'Lịch sử'),
        el('ul', { class: 'small' }, tl.items.map((t) => el('li', {}, `${admin.dt(t.created_at)} – ${t.kindLabel}${t.detail ? `: ${t.detail}` : ''} (${t.status})`)))));
      $('#p-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    async 'p-save'(f) {
      try {
        await apiClient.put(`/api/admin/prospects/${encodeURIComponent(f.dataset.phone)}`, { stage: f.stage.value, note: f.note.value, assignedTo: f.assignedTo.value ? Number(f.assignedTo.value) : null });
        toast('Đã lưu', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
