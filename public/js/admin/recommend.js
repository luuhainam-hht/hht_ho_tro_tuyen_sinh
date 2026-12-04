/**
 * Tab "Gợi ý ngành" (Phòng Tuyển sinh, Quản trị hệ thống):
 *  - Câu hỏi trắc nghiệm sở thích: thêm, sửa, xóa, ẩn/hiện, sắp thứ tự (mỗi nhóm R/I/A/S/E/C cần ít nhất 1 câu đang bật).
 *  - Ưu tiên ngành: bật "Ưu tiên gợi ý" cho ngành cần tuyển nhiều; ngành chỉ tiêu cao/còn nhiều suất được cộng điểm theo
 *    mức RECOMMEND_PRIORITY_BOOST; ngành đã đủ chỉ tiêu không được gợi ý.
 */
(function () {
  'use strict';
  let qs = null;
  let pr = null;

  function editor(q = null) {
    const d = q || { type: 'R', is_active: true };
    return el('form', { class: 'form panel mb-m', 'data-action': 'rq-save', 'data-id': q ? q.id : '' },
      el('h3', {}, q ? 'Sửa câu hỏi' : 'Thêm câu hỏi'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Nhóm sở thích (Holland)', el('select', { name: 'type' }, Object.entries(qs.labels).map(([k, v]) => el('option', { value: k, selected: k === d.type }, `${k} – ${v}`)))),
        el('label', {}, 'Thứ tự', el('input', { name: 'orderNo', type: 'number', min: '0', value: d.order_no ?? '' }))),
      el('label', {}, 'Nội dung câu hỏi (thí sinh chọn mức 1–5)', el('textarea', { name: 'text', rows: '2', required: true, minlength: '5', maxlength: '300', placeholder: 'vd: Em thích lắp ráp, sửa chữa thiết bị điện tử.' }, d.text || '')),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isActive', checked: d.is_active !== false }), 'Đang dùng trên trang Gợi ý ngành'),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, q ? 'Lưu' : 'Thêm câu hỏi'), el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'rq-cancel' }, 'Hủy')));
  }

  function questionsView() {
    const counts = Object.fromEntries(Object.keys(qs.labels).map((t) => [t, qs.questions.filter((q) => q.type === t && q.is_active).length]));
    return [
      el('div', { class: 'kpi-row' }, Object.entries(qs.labels).map(([t, label]) => el('div', { class: `kpi ${counts[t] ? '' : 'kpi--stop'}` },
        el('small', {}, `${t} – ${label}`), el('strong', {}, String(counts[t])), el('small', {}, 'câu đang dùng')))),
      el('div', { class: 'toolbar' }, el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'rq-new' }, '+ Thêm câu hỏi'),
        el('a', { class: 'btn btn--sm', href: '/goi-y-nganh.html', target: '_blank', rel: 'noopener' }, 'Xem trang Gợi ý ngành ↗')),
      el('div', { id: 'rq-editor' }),
      admin.table(['#', 'Nhóm', 'Câu hỏi', 'Trạng thái', 'Sửa lần cuối', ''], qs.questions.map((q) => el('tr', { class: q.is_active ? '' : 'row-muted' },
        el('td', {}, String(q.order_no)),
        el('td', {}, el('span', { class: `type-dot type-dot--${q.type}` }, q.type), el('div', { class: 'tiny muted' }, qs.labels[q.type])),
        el('td', {}, q.text),
        el('td', {}, el('span', { class: `badge ${q.is_active ? 'badge--go' : ''}` }, q.is_active ? 'Đang dùng' : 'Đang ẩn')),
        el('td', { class: 'small audit-time' }, admin.dt(q.updated_at)),
        el('td', {}, el('div', { class: 'btn-row nowrap' },
          el('button', { class: 'btn btn--sm', 'data-action': 'rq-edit', 'data-id': q.id }, 'Sửa'),
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'rq-toggle', 'data-id': q.id, 'data-on': String(!q.is_active) }, q.is_active ? 'Ẩn' : 'Hiện'),
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'rq-delete', 'data-id': q.id }, 'Xóa'))))), 'Chưa có câu hỏi'),
    ];
  }

  function prioritiesView() {
    const boost = pr.settings.find((c) => c.key === 'RECOMMEND_PRIORITY_BOOST');
    const topN = pr.settings.find((c) => c.key === 'RECOMMEND_TOP_N');
    const q = (m) => m.quota;
    return [
      el('section', { class: 'panel settings mb-m' }, el('h3', { class: 'mb-0' }, 'Cách ưu tiên'),
        el('p', { class: 'hint' }, 'Điểm cộng = mức ưu tiên × (½ nếu ngành được bật "Ưu tiên gợi ý" + ½ × tỉ lệ chỉ tiêu của ngành so với ngành nhiều chỉ tiêu nhất). Ngành đã đủ chỉ tiêu không được gợi ý. Kết quả vẫn dựa chủ yếu vào sở thích của thí sinh.'),
        el('form', { class: 'settings-form', 'data-action': 'rp-settings' }, [boost, topN].filter(Boolean).map(admin.configField),
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu')))),
      admin.table(['Ưu tiên', 'Ngành', 'Khoa', 'Tổng chỉ tiêu các hệ', 'Giới hạn nhận hồ sơ', ''], pr.majors.map((m) => el('tr', {},
        el('td', {}, el('label', { class: 'switch' }, el('input', { type: 'checkbox', 'data-action-change': 'rp-toggle', 'data-code': m.code, checked: m.recommend_priority }), el('span', {}, m.recommend_priority ? 'Bật' : 'Tắt'))),
        el('td', {}, el('strong', {}, m.name)),
        el('td', { class: 'small' }, m.faculty),
        el('td', {}, m.program_quota ? m.program_quota.toLocaleString('vi-VN') : '–'),
        el('td', { class: 'small' }, q(m)?.status && q(m).status !== 'NONE' ? [`${q(m).used}/${q(m).limit} `, q(m).status === 'FULL' ? el('span', { class: 'badge badge--stop' }, 'Đủ chỉ tiêu') : q(m).status === 'WARN' ? el('span', { class: 'badge badge--warn' }, `Còn ${q(m).remaining}`) : el('span', { class: 'badge badge--go' }, `Còn ${q(m).remaining}`)] : 'Không giới hạn'),
        el('td', {})))),
    ];
  }

  admin.register({
    id: 'recommend', title: 'Gợi ý ngành', perm: 'RECOMMEND_MANAGE', events: ['CATALOG_UPDATED', 'RECOMMEND_QUESTIONS_UPDATED'],
    async render(root) {
      const view = root.dataset.recView || 'QUESTIONS';
      if (view === 'QUESTIONS') qs = await apiClient.get('/api/admin/recommend/questions');
      else pr = await apiClient.get('/api/admin/recommend/priorities');
      root.replaceChildren(
        el('div', { class: 'subtabs', role: 'tablist' }, [['QUESTIONS', 'Câu hỏi trắc nghiệm'], ['PRIORITY', 'Ưu tiên ngành chỉ tiêu cao']].map(([k, label]) => el('button', {
          class: `btn btn--sm ${k === view ? 'btn--primary' : ''}`, role: 'tab', 'aria-selected': String(k === view), 'data-action': 'rec-view', 'data-value': k,
        }, label))),
        view === 'QUESTIONS' ? questionsView() : prioritiesView());
      $$('[data-action-change="rp-toggle"]', root).forEach((inp) => inp.addEventListener('change', async () => {
        try {
          await apiClient.put(`/api/admin/recommend/priorities/${encodeURIComponent(inp.dataset.code)}`, { priority: inp.checked });
          inp.nextElementSibling.textContent = inp.checked ? 'Bật' : 'Tắt';
          toast(inp.checked ? 'Đã bật ưu tiên gợi ý' : 'Đã tắt ưu tiên gợi ý', 'ok');
        } catch (e) { inp.checked = !inp.checked; toast(e.message, 'error'); }
      }));
    },
  });

  const box = () => $('#rq-editor');
  actionDelegate.register({
    'rec-view': (b) => { $('#tab').dataset.recView = b.dataset.value; admin.reload(); },
    'rq-new': () => { box().replaceChildren(editor()); $('textarea', box()).focus(); },
    'rq-edit': (b) => { box().replaceChildren(editor(qs.questions.find((q) => String(q.id) === b.dataset.id))); box().scrollIntoView({ behavior: 'smooth' }); },
    'rq-cancel': () => box().replaceChildren(),
    async 'rq-save'(f) {
      const fd = new FormData(f);
      const body = { type: fd.get('type'), text: fd.get('text'), isActive: fd.get('isActive') === 'on', orderNo: fd.get('orderNo') === '' ? undefined : Number(fd.get('orderNo')) };
      try {
        if (f.dataset.id) await apiClient.put(`/api/admin/recommend/questions/${f.dataset.id}`, body);
        else await apiClient.post('/api/admin/recommend/questions', body);
        toast('Đã lưu – trang Gợi ý ngành dùng ngay', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'rq-toggle'(b) {
      try { await apiClient.put(`/api/admin/recommend/questions/${b.dataset.id}`, { isActive: b.dataset.on === 'true' }); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'rq-delete'(b) {
      if (!(await confirmDialog('Xóa câu hỏi này? Kết quả gợi ý cũ vẫn giữ nguyên.', { okText: 'Xóa', danger: true }))) return;
      try { await apiClient.del(`/api/admin/recommend/questions/${b.dataset.id}`); toast('Đã xóa', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'rp-settings'(form) {
      const changed = $$('[data-config]', form).filter((i) => i.value.trim() !== i.dataset.initial);
      if (!changed.length) { toast('Chưa có thay đổi nào', 'info'); return; }
      for (const inp of changed) {
        try { const r = await apiClient.put(`/api/admin/recommend/settings/${inp.dataset.config}`, { value: inp.value.trim() }); inp.dataset.initial = r.config.value; } catch (e) { toast(e.message, 'error'); return; }
      }
      toast('Đã lưu', 'ok');
    },
  });
})();
