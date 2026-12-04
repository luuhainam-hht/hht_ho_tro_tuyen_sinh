/**
 * Tab "Kinh phí nhập học" (Phòng Tuyển sinh, Quản trị; Cán bộ Khoa: ngành của khoa mình).
 * Mỗi khoản: loại (học phí, khoản thu, thu hộ – chi hộ, học bổng đầu vào, miễn giảm), số tiền hoặc mức bằng chữ,
 * điều kiện áp dụng, "đã gồm trong học phí", ngành (trống = mọi ngành), hệ (trống = mọi hệ).
 * Bên phải: xem trước đúng khối thí sinh thấy trên trang chi tiết ngành.
 */
(function () {
  'use strict';
  let data = null;
  const vnd = (n) => (n || n === 0 ? `${Number(n).toLocaleString('vi-VN')} đ` : '');
  const PAYABLE = ['TUITION', 'FEE', 'COLLECT'];
  const REDUCTION = ['SCHOLARSHIP', 'DISCOUNT'];
  const KIND_BADGE = { TUITION: 'badge--wait', FEE: '', COLLECT: '', SCHOLARSHIP: 'badge--go', DISCOUNT: 'badge--go' };
  const HINT = {
    TUITION: 'vd: Học phí năm thứ nhất – 10.000.000 đ',
    FEE: 'vd: Đồng phục – 300.000 đ (tích "đã gồm trong học phí" nếu nằm trong 10 triệu)',
    COLLECT: 'vd: Bảo hiểm y tế, khám sức khỏe – Nhà trường thu hộ',
    SCHOLARSHIP: 'vd: Học bổng đầu vào – giảm 2.000.000 đ, điều kiện: điểm thi tốt nghiệp ≥ 20',
    DISCOUNT: 'vd: Hộ nghèo, cận nghèo – miễn 100% học phí (NĐ 81/2021)',
  };

  /** Gộp khoản chung + khoản riêng (giống máy chủ) để xem trước. */
  function summarize(code) {
    const items = data.items.filter((i) => i.is_active && (!i.major_code || i.major_code === code));
    const own = items.filter((i) => i.major_code === code);
    const keys = new Set(own.map((r) => `${r.kind}|${r.title.toLowerCase()}`));
    const merged = [...items.filter((r) => !r.major_code && !keys.has(`${r.kind}|${r.title.toLowerCase()}`)), ...own];
    const order = ['TUITION', 'FEE', 'COLLECT', 'SCHOLARSHIP', 'DISCOUNT'];
    merged.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.order_no - b.order_no);
    const payable = merged.filter((i) => PAYABLE.includes(i.kind));
    const total = payable.filter((i) => !i.in_tuition).reduce((s, i) => s + Number(i.amount || 0), 0);
    const reductions = merged.filter((i) => REDUCTION.includes(i.kind));
    return { items: merged, payable, reductions, total, bestCase: reductions.length ? Math.max(0, total - reductions.reduce((s, i) => s + Number(i.amount || 0), 0)) : null };
  }

  function editor(i = null) {
    const d = i || { kind: 'FEE', is_active: true, major_code: data.scopeFaculty ? (data.majors[0]?.code || '') : ($('#tab').dataset.feeMajor || '') };
    const form = el('form', { class: 'form panel mb-m', 'data-action': 'fee-save', 'data-id': i ? i.id : '' },
      el('h3', {}, i ? `Sửa: ${i.title}` : 'Thêm khoản kinh phí'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Loại khoản', el('select', { name: 'kind' }, Object.entries(data.kinds).map(([k, v]) => el('option', { value: k, selected: k === d.kind }, v)))),
        el('label', {}, 'Áp dụng cho ngành', el('select', { name: 'majorCode' },
          data.scopeFaculty ? null : el('option', { value: '' }, 'Mọi ngành (khoản chung)'),
          data.majors.map((m) => el('option', { value: m.code, selected: m.code === d.major_code }, `${m.name} – ${m.faculty}`)))),
        el('label', {}, 'Áp dụng cho hệ', el('select', { name: 'level' }, el('option', { value: '' }, 'Mọi hệ'),
          data.levels.map((l) => el('option', { value: l.code, selected: l.code === d.level }, l.shortName))))),
      el('label', {}, 'Tên khoản', el('input', { name: 'title', value: d.title || '', required: true, maxlength: '200', placeholder: 'vd: Đồng phục' }), el('span', { class: 'hint', 'data-hint': '' }, HINT[d.kind])),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Số tiền (đồng)', el('input', { name: 'amount', type: 'number', min: '0', step: '1000', value: d.amount ?? '', inputmode: 'numeric', placeholder: 'vd: 300000' }), el('span', { class: 'hint', 'data-money': '' })),
        el('label', {}, 'Hoặc mức bằng chữ', el('input', { name: 'amountText', value: d.amount_text || '', maxlength: '100', placeholder: 'vd: Miễn 100% học phí' }))),
      el('label', {}, 'Điều kiện áp dụng / thuộc diện', el('input', { name: 'condition', value: d.condition || '', maxlength: '500', placeholder: 'vd: Điểm thi tốt nghiệp THPT ≥ 20; Hộ nghèo, cận nghèo; Con thương binh…' })),
      el('label', {}, 'Ghi chú', el('input', { name: 'note', value: d.note || '', maxlength: '500' })),
      el('div', { class: 'form-grid' },
        el('label', { class: 'check', 'data-intuition': '' }, el('input', { type: 'checkbox', name: 'inTuition', checked: Boolean(d.in_tuition) }), 'Đã gồm trong học phí (hiện "trong đó…", không cộng thêm vào tổng)'),
        el('label', {}, 'Thứ tự', el('input', { name: 'orderNo', type: 'number', min: '0', value: d.order_no ?? 0 })),
        el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isActive', checked: d.is_active !== false }), 'Hiển thị cho thí sinh')),
      el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, i ? 'Lưu' : 'Thêm'), el('button', { class: 'btn btn--ghost', type: 'button', 'data-action': 'fee-cancel' }, 'Hủy')));
    const sync = () => {
      const k = form.kind.value;
      $('[data-hint]', form).textContent = HINT[k];
      $('[data-intuition]', form).hidden = !['FEE', 'COLLECT'].includes(k);
      $('[data-money]', form).textContent = form.amount.value ? vnd(form.amount.value) : '';
    };
    form.addEventListener('input', sync); form.addEventListener('change', sync); sync();
    return form;
  }

  function table(list, sel) {
    const majorName = (c) => data.allMajors.find((m) => m.code === c)?.name || c;
    const levelName = (c) => data.levels.find((l) => l.code === c)?.shortName || c;
    return admin.table(['Loại', 'Khoản', 'Số tiền', 'Điều kiện', sel ? 'Hệ' : 'Phạm vi', ''], list.map((i) => el('tr', { class: i.is_active ? '' : 'row-muted' },
      el('td', {}, el('span', { class: `badge ${KIND_BADGE[i.kind]}` }, data.kinds[i.kind])),
      el('td', { class: 'fee-title-cell' }, el('strong', {}, i.title), i.in_tuition ? el('div', { class: 'tiny muted' }, 'đã gồm trong học phí') : null, i.note ? el('div', { class: 'tiny muted' }, i.note) : null,
        i.is_active ? null : el('span', { class: 'badge' }, 'Đang ẩn')),
      el('td', { class: 'nowrap' }, REDUCTION.includes(i.kind) && i.amount ? `− ${vnd(i.amount)}` : (vnd(i.amount) || i.amount_text || '–')),
      el('td', { class: 'small' }, i.condition || '–'),
      el('td', { class: 'small' }, sel ? null : (i.major_code ? majorName(i.major_code) : 'Mọi ngành'), el('div', { class: sel ? '' : 'tiny muted' }, i.level ? `Hệ ${levelName(i.level)}` : 'Mọi hệ')),
      el('td', {}, i.can_edit ? el('div', { class: 'btn-row nowrap' },
        el('button', { class: 'btn btn--sm', 'data-action': 'fee-edit', 'data-id': i.id }, 'Sửa'),
        el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'fee-delete', 'data-id': i.id, 'data-title': i.title }, 'Xóa')) : el('span', { class: 'tiny muted' }, 'Chỉ xem')))), 'Chưa có khoản nào');
  }

  admin.register({
    id: 'fees', title: 'Kinh phí nhập học', perm: 'FEE_MANAGE', events: ['CATALOG_UPDATED'],
    async render(root) {
      data = await apiClient.get('/api/admin/catalog/fees');
      const sel = root.dataset.feeMajor ?? (data.scopeFaculty ? (data.majors[0]?.code || '') : '');
      const list = data.items.filter((i) => (sel ? i.major_code === sel : !i.major_code));
      const preview = sel ? summarize(sel) : summarize('__none__');
      const majorName = data.allMajors.find((m) => m.code === sel)?.name;
      root.replaceChildren(
        el('p', { class: 'small muted' }, 'Giới thiệu kinh phí nhập học cho thí sinh: học phí, các khoản thu (đồng phục, BHYT…), thu hộ – chi hộ, học bổng đầu vào và trường hợp được miễn giảm. Khoản "Mọi ngành" hiện ở mọi ngành; khoản riêng của ngành cùng tên sẽ thay khoản chung.'),
        el('form', { class: 'toolbar', 'data-action': 'fee-filter' },
          el('label', { class: 'grow' }, 'Xem khoản của', el('select', { name: 'major' },
            data.scopeFaculty ? null : el('option', { value: '' }, 'Khoản chung (mọi ngành)'),
            data.majors.map((m) => el('option', { value: m.code, selected: m.code === sel }, `${m.name} – ${m.faculty}`)))),
          el('button', { class: 'btn btn--sm', type: 'submit' }, 'Xem'),
          el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'fee-new' }, '+ Thêm khoản')),
        el('div', { id: 'fee-editor' }),
        el('div', { class: 'fee-admin-grid' },
          el('section', {}, el('h3', {}, sel ? `Khoản riêng của ngành ${majorName}` : 'Khoản áp dụng chung'), table(list, sel)),
          el('aside', { class: 'panel' }, el('p', { class: 'eyebrow' }, 'Xem trước trên trang tuyển sinh'),
            hht.feeBox(preview, { title: sel ? `Kinh phí nhập học – ${majorName}` : 'Kinh phí nhập học (chung)', levelName: (c) => data.levels.find((l) => l.code === c)?.shortName || c })
              || el('p', { class: 'muted small' }, 'Chưa có khoản nào để hiển thị.'),
            sel ? el('a', { class: 'btn btn--sm mt-s', href: `/nganh-chi-tiet.html?code=${encodeURIComponent(sel)}`, target: '_blank', rel: 'noopener' }, 'Mở trang ngành ↗') : null)));
    },
  });

  const box = () => $('#fee-editor');
  const show = (n) => { box().replaceChildren(n); box().scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  function body(f) {
    const fd = new FormData(f);
    return {
      kind: fd.get('kind'), majorCode: fd.get('majorCode') || null, level: fd.get('level') || null, title: fd.get('title'),
      amount: fd.get('amount') === '' ? null : Number(fd.get('amount')), amountText: fd.get('amountText') || '', condition: fd.get('condition') || '',
      note: fd.get('note') || '', inTuition: ['FEE', 'COLLECT'].includes(fd.get('kind')) && fd.get('inTuition') === 'on',
      orderNo: Number(fd.get('orderNo') || 0), isActive: fd.get('isActive') === 'on',
    };
  }
  actionDelegate.register({
    'fee-filter'(f) { $('#tab').dataset.feeMajor = f.major.value; admin.reload(); },
    'fee-new': () => show(editor()),
    'fee-edit': (b) => show(editor(data.items.find((i) => String(i.id) === b.dataset.id))),
    'fee-cancel': () => box()?.replaceChildren(),
    async 'fee-save'(f) {
      try {
        const b = body(f);
        if (f.dataset.id) await apiClient.put(`/api/admin/catalog/fees/${f.dataset.id}`, b);
        else await apiClient.post('/api/admin/catalog/fees', b);
        $('#tab').dataset.feeMajor = b.majorCode || '';
        toast('Đã lưu – trang ngành và trợ lý cập nhật ngay', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'fee-delete'(b) {
      if (!(await confirmDialog(`Xóa khoản "${b.dataset.title}"?`, { okText: 'Xóa', danger: true }))) return;
      try { await apiClient.del(`/api/admin/catalog/fees/${b.dataset.id}`); toast('Đã xóa', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
