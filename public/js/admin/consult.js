/**
 * Tab "Phân công tư vấn" (CONSULT_MANAGE – Phòng Tuyển sinh, Quản trị): với từng cán bộ (thẻ liên hệ) chọn có nhận tư vấn,
 * tư vấn những hệ nào, tối đa bao nhiêu người cùng lúc, có cho san sẻ khi quá tải; xem số người đang tư vấn;
 * "San sẻ bớt" chuyển phần vượt mức sang cán bộ cùng hệ còn chỗ.
 */
(function () {
  'use strict';
  let data = null;
  let levels = [];

  function loadBar(a) {
    const pct = a.consultCapacity ? Math.min(100, Math.round((a.load / a.consultCapacity) * 100)) : 100;
    const fill = el('span', { class: pct >= 100 ? 'is-full' : pct >= 80 ? 'is-warn' : '' });
    fill.style.width = `${pct}%`;
    return el('div', { class: 'load-bar' }, el('span', { class: 'load-track' }, fill), el('strong', {}, `${a.load}/${a.consultCapacity}`));
  }

  function row(a) {
    return el('tr', { class: a.consultEnabled ? '' : 'muted' },
      el('td', {}, el('div', { class: 'btn-row nowrap' },
        a.photoUrl ? el('img', { class: 'thumb', src: a.photoUrl, alt: '' }) : null,
        el('div', {}, el('strong', {}, a.fullName), el('div', { class: 'tiny muted' }, a.position),
          el('div', { class: 'tiny' }, a.staffName ? `Tài khoản: ${a.staffName}` : el('span', { class: 'muted' }, 'Chưa gắn tài khoản (gắn ở tab Đội ngũ tư vấn để cán bộ tự thấy yêu cầu)')),
          a.isVisible ? null : el('span', { class: 'badge' }, 'Thẻ đang ẩn')))),
      el('td', {}, el('form', { class: 'consult-form', 'data-action': 'consult-save', 'data-id': a.id },
        el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'consultEnabled', checked: a.consultEnabled }), 'Nhận tư vấn'),
        el('div', { class: 'btn-row' }, levels.map((l) => el('label', { class: 'check small' }, el('input', { type: 'checkbox', name: 'consultLevels', value: l.code, checked: a.consultLevels.includes(l.code) }), l.abbr))),
        el('span', { class: 'tiny muted' }, 'Không chọn hệ nào = tư vấn mọi hệ'),
        el('div', { class: 'btn-row' },
          el('label', { class: 'small' }, 'Tối đa ', el('input', { name: 'consultCapacity', type: 'number', min: '0', max: '10000', value: a.consultCapacity }), ' người'),
          el('label', { class: 'check small' }, el('input', { type: 'checkbox', name: 'consultShare', checked: a.consultShare }), 'Cho san sẻ khi quá tải'),
          el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lưu')))),
      el('td', {}, loadBar(a), a.waiting ? el('div', { class: 'tiny' }, `${a.waiting} yêu cầu chưa nhận`) : null),
      el('td', { class: 'small' }, `${a.done30} đã xong`, el('div', { class: 'tiny muted' }, a.avgHours !== null ? `TB ${a.avgHours} giờ/yêu cầu` : '')),
      el('td', {}, a.load > a.consultCapacity ? el('button', { class: 'btn btn--sm btn--tag', 'data-action': 'consult-rebalance', 'data-id': a.id, 'data-name': a.fullName }, 'San sẻ bớt') : null));
  }

  admin.register({
    id: 'consult', title: 'Phân công tư vấn', perm: 'CONSULT_MANAGE', events: ['HANDOFF_CREATED', 'HANDOFF_UPDATED', 'CATALOG_UPDATED'],
    async render(root) {
      const [ov, meta] = await Promise.all([apiClient.get('/api/admin/consult'), hht.meta()]);
      data = ov; levels = meta.levelList || [];
      const over = data.advisors.filter((a) => a.consultEnabled && a.load > a.consultCapacity).length;
      root.replaceChildren(
        el('p', { class: 'small' }, 'Thí sinh bấm "Liên hệ với cán bộ" ở trang Liên hệ, chọn hệ quan tâm và cô/thầy muốn được tư vấn. Đặt "Tối đa N người" = số yêu cầu đang mở một cán bộ nhận cùng lúc. Khi cán bộ đã đủ người, yêu cầu mới tự chuyển cho cán bộ CÙNG HỆ đang ít việc nhất (nếu bật tự san sẻ).'),
        el('form', { class: 'panel settings', 'data-action': 'consult-config' },
          el('div', { class: 'btn-row' },
            el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'enabled', checked: data.config.enabled }), 'Hiện nút "Liên hệ với cán bộ" trên trang Liên hệ'),
            el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'autoBalance', checked: data.config.autoBalance }), 'Tự san sẻ khi cán bộ được chọn đã đủ người'),
            el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lưu cài đặt'))),
        el('div', { class: 'kpis mt-m' },
          el('div', { class: 'kpi' }, el('span', {}, 'Cán bộ nhận tư vấn'), el('strong', {}, String(data.advisors.filter((a) => a.consultEnabled).length))),
          el('div', { class: 'kpi' }, el('span', {}, 'Yêu cầu đang mở'), el('strong', {}, String(data.advisors.reduce((s, a) => s + a.load, 0) + data.unassigned))),
          el('div', { class: 'kpi' }, el('span', {}, 'Chưa có cán bộ'), el('strong', {}, String(data.unassigned)), el('span', { class: 'small' }, 'xử lý ở tab Câu hỏi chờ cán bộ')),
          el('div', { class: 'kpi' }, el('span', {}, 'Cán bộ quá tải'), el('strong', {}, String(over)),
            over ? el('button', { class: 'btn btn--sm btn--tag', 'data-action': 'consult-rebalance', 'data-id': '', 'data-name': 'mọi cán bộ quá tải' }, 'San sẻ tất cả') : null)),
        admin.table(['Cán bộ', 'Nhận tư vấn – hệ – số người tối đa', 'Đang tư vấn', '30 ngày qua', ''], data.advisors.map(row), 'Chưa có thẻ cán bộ – thêm ở tab Đội ngũ tư vấn'));
    },
  });

  actionDelegate.register({
    async 'consult-config'(f) {
      try { await apiClient.put('/api/admin/consult/config', { enabled: f.enabled.checked, autoBalance: f.autoBalance.checked }); hht.resetMeta?.(); toast('Đã lưu cài đặt', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'consult-save'(f) {
      const fd = new FormData(f);
      try {
        await apiClient.put(`/api/admin/consult/advisors/${f.dataset.id}`, {
          consultEnabled: f.consultEnabled.checked, consultShare: f.consultShare.checked, consultCapacity: Number(fd.get('consultCapacity') || 0), consultLevels: fd.getAll('consultLevels'),
        });
        toast('Đã lưu phân công', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'consult-rebalance'(b) {
      if (!(await confirmDialog(`San sẻ yêu cầu vượt mức của ${b.dataset.name} sang cán bộ cùng hệ còn chỗ?`, { okText: 'San sẻ' }))) return;
      try {
        const r = await apiClient.post('/api/admin/consult/rebalance', b.dataset.id ? { cardId: Number(b.dataset.id) } : {});
        toast(r.moved ? `Đã chuyển ${r.moved} yêu cầu: ${r.detail.slice(0, 3).map((x) => `${x.from} → ${x.to}`).join('; ')}` : 'Không còn cán bộ cùng hệ nào còn chỗ – tăng số người tối đa hoặc thêm cán bộ', r.moved ? 'ok' : 'info');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
