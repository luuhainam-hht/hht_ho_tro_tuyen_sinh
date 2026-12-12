(function () {
  'use strict';
  /**
   * Tab "Nhập liệu AI": tải Excel/CSV, dán bảng hoặc gõ yêu cầu bằng lời -> xem trước từng dòng (thêm mới / cập nhật
   * cũ -> mới / lỗi / cần xem lại) -> chọn dòng -> Nạp. Không ghi gì vào dữ liệu thật trước khi bấm Nạp.
   */
  const ACTION = {
    CREATE: ['Thêm mới', 'badge--go'], UPDATE: ['Cập nhật', 'badge--wait'], SAME: ['Không đổi', ''], ERROR: ['Lỗi', 'badge--stop'], APPLIED: ['Đã nạp', 'badge--go'],
  };
  const STATUS = { PENDING: ['Chờ duyệt', 'badge--warn'], PARTIAL: ['Đã nạp một phần', 'badge--wait'], APPLIED: ['Đã nạp', 'badge--go'] };
  const SOURCE = { FILE: 'Tệp', PASTE: 'Bảng dán', COMMAND: 'Yêu cầu bằng lời' };
  // Trường riêng từng dòng – không đưa vào "Giá trị chung cho cả bảng".
  const ROW_ONLY = { MAJOR: ['code', 'name', 'description', 'internalNote', 'tuition'], FEE: ['title', 'amount', 'amountText'], FAQ: ['question', 'answer'], SCHEDULE: ['title', 'dateFrom', 'dateTo', 'detail'], DOC: ['title', 'detail', 'quantity'], CONSULTANT: ['fullName', 'phone', 'zaloPhone', 'email', 'intro'] };
  const FILTERS = [['ALL', 'Tất cả', 'total'], ['CREATE', 'Thêm mới', 'CREATE'], ['UPDATE', 'Cập nhật', 'UPDATE'], ['REVIEW', 'Cần xem lại (vàng)', 'REVIEW'],
    ['ERROR', 'Lỗi', 'ERROR'], ['SAME', 'Không đổi', 'SAME'], ['APPLIED', 'Đã nạp', 'APPLIED']];
  let view = { filter: 'ALL', q: '', editing: null, mode: 'file' };
  let data = null;

  const tab = () => $('#tab');
  const batchId = () => tab().dataset.impId || '';
  const open = (id) => { tab().dataset.impId = id ? String(id) : ''; view = { ...view, filter: 'ALL', q: '', editing: null }; admin.reload(); };

  admin.register({
    id: 'import', title: 'Nhập liệu AI', perm: 'IMPORT_DATA', events: [],
    async render(root) {
      if (root.dataset.impId) return renderBatch(root, await apiClient.get(`/api/admin/import/${root.dataset.impId}`));
      return renderList(root);
    },
  });

  // ------------------------------------------------------------------ danh sách + tạo lô
  async function renderList(root) {
    const { items } = await apiClient.get('/api/admin/import');
    const modeBtn = (m, label) => el('button', { type: 'button', class: `chip${view.mode === m ? ' is-on' : ''}`, 'aria-pressed': String(view.mode === m), 'data-action': 'imp-mode', 'data-mode': m }, label);
    const forms = {
      file: el('form', { class: 'form', 'data-action': 'imp-upload' },
        el('label', {}, 'File Excel (.xlsx), CSV, Word (.docx) hoặc PDF, tối đa 5 MB', el('input', { type: 'file', name: 'file', accept: '.xlsx,.csv,.tsv,.docx,.pdf', required: true })),
        el('p', { class: 'hint' }, 'Mỗi trang (sheet) hoặc mỗi bảng trong file Word được nhận dạng riêng: Ngành học, Kinh phí, Hỏi đáp, Lịch tuyển sinh, Hồ sơ cần nộp, Đội ngũ tư vấn. Word/PDF không có bảng: AI đọc văn bản và trích thành các dòng (cần khóa AI).'),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Tải lên và xem trước'))),
      paste: el('form', { class: 'form', 'data-action': 'imp-paste' },
        el('label', {}, 'Dán bảng (chép từ Excel/Google Sheets, gồm cả dòng tiêu đề)', el('textarea', { name: 'text', rows: '7', required: true, placeholder: 'Mã ngành\tTên ngành\tKhoa\tHệ\tHọc phí/tháng\n6520263\tCơ điện tử\tKỹ thuật Điện – Điện tử\tTC, CĐ\t2,1 - 2,5 triệu' })),
        el('label', {}, 'Tên lô (không bắt buộc)', el('input', { name: 'title', maxlength: '200', placeholder: 'vd: Học phí 2027' })),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Xem trước'))),
      command: el('form', { class: 'form', 'data-action': 'imp-command' },
        el('label', {}, 'Viết yêu cầu thay đổi', el('textarea', { name: 'text', rows: '4', required: true, maxlength: '2000', placeholder: 'vd: Chuyển ngành Cơ điện tử sang khoa Kỹ thuật Điện – Điện tử' })),
        el('div', { class: 'btn-row' }, ['Chuyển ngành Cơ điện tử sang khoa Kỹ thuật Điện – Điện tử', 'Ngành Tiếng Trung hệ CĐ được Nhà nước hỗ trợ 70%', 'Thêm khoản Đồng phục 350.000 đ cho mọi ngành']
          .map((t) => el('button', { type: 'button', class: 'chip', 'data-action': 'imp-example', 'data-text': t }, t))),
        el('p', { class: 'hint' }, 'AI đọc yêu cầu và danh sách ngành hiện có rồi lập các dòng thay đổi để anh/chị duyệt – chưa ghi gì cho tới khi bấm Nạp. Cần khóa AI ở tab Cài đặt AI.'),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary' }, 'Lập danh sách thay đổi'))),
    };
    root.replaceChildren(
      el('p', { class: 'small muted' }, 'Tải file, dán bảng hoặc gõ yêu cầu: hệ thống nhận ra bảng gì, ghép cột vào đúng trường, so với dữ liệu hiện có và tô màu từng ô. Anh/chị xem, sửa, chọn dòng rồi bấm Nạp.'),
      el('section', { class: 'panel' }, el('h3', {}, 'Tạo lô nhập liệu mới'),
        el('div', { class: 'btn-row mb-s' }, modeBtn('file', 'Tải file Excel/CSV'), modeBtn('paste', 'Dán bảng'), modeBtn('command', 'Yêu cầu bằng lời (AI)')),
        forms[view.mode]),
      el('h3', { class: 'mt-m' }, 'Các lô gần đây'),
      admin.table(['Lô', 'Nguồn', 'Trạng thái', 'Số dòng', 'Người tạo', ''], items.map((b) => el('tr', {},
        el('td', {}, el('strong', {}, b.title)),
        el('td', { class: 'small' }, SOURCE[b.source] || b.source),
        el('td', {}, el('span', { class: `badge ${STATUS[b.status]?.[1] || ''}` }, STATUS[b.status]?.[0] || b.status), b.applied_count ? el('div', { class: 'tiny muted' }, `Đã nạp ${b.applied_count} dòng`) : null),
        el('td', { class: 'small' }, String(b.row_count)),
        el('td', { class: 'small' }, b.created_by_name || '—', el('div', { class: 'tiny muted' }, admin.dt(b.created_at))),
        el('td', {}, el('button', { class: 'btn btn--sm', 'data-action': 'imp-open', 'data-id': b.id }, 'Mở')))), 'Chưa có lô nào'));
  }

  // ------------------------------------------------------------------ chi tiết lô
  function fieldOptions(kinds, kind, selected) {
    return [el('option', { value: '' }, '— bỏ qua cột —'), ...Object.entries(kinds[kind].fields).map(([f, label]) => el('option', { value: f, selected: f === selected }, label))];
  }
  function tablePanel(t, ti, kinds) {
    const kind = t.skip ? 'SKIP' : t.kind;
    const mapped = new Set(Object.values(t.mapping || {}));
    const width = Math.max(0, ...t.grid.map((r) => r.length));
    const mapperText = t.mapper === 'AI' ? `AI ghép cột (độ tin cậy ${Math.round((t.confidence || 0) * 100)}%)` : t.mapper === 'MANUAL' ? 'Cán bộ đã chỉnh cách ghép' : `Ghép theo tên cột (độ tin cậy ${Math.round((t.confidence || 0) * 100)}%)`;
    const head = el('tr', {}, el('th', { class: 'imp-rn' }, ''), Array.from({ length: width }, (_, ci) => el('th', {},
      t.skip ? '' : el('select', { 'data-col': String(ci), 'aria-label': `Cột ${ci + 1}` }, fieldOptions(kinds, t.kind, t.mapping?.[ci])))));
    const shown = t.grid.slice(0, Math.max(t.headerRow + 6, 6));
    const body = shown.map((r, ri) => el('tr', { class: ri === t.headerRow ? 'imp-head-row' : ri < t.headerRow ? 'imp-pre-row' : '' },
      el('td', { class: 'imp-rn' }, String(ri + 1)), Array.from({ length: width }, (_, ci) => el('td', {}, r[ci] || ''))));
    const globalsFields = t.skip ? [] : Object.entries(kinds[t.kind].fields).filter(([f]) => !mapped.has(f) && !(ROW_ONLY[t.kind] || []).includes(f));
    return el('details', { class: 'panel imp-table', open: true },
      el('summary', {}, el('strong', {}, `Bảng "${t.sheet}"`), ` · ${t.rowCount} dòng · `, t.skip ? el('span', { class: 'badge' }, 'Bỏ qua') : el('span', { class: 'imp-kind' }, kinds[t.kind].label), ' ', el('span', { class: 'small muted' }, mapperText)),
      el('form', { class: 'form', 'data-action': 'imp-table', 'data-t': String(ti) },
        el('p', { class: 'small muted mb-0' }, mapperText),
        el('div', { class: 'form-grid' },
          el('label', {}, 'Bảng này là', el('select', { name: 'kind' },
            Object.entries(kinds).map(([k, v]) => el('option', { value: k, selected: k === kind }, v.label)), el('option', { value: 'SKIP', selected: kind === 'SKIP' }, 'Bỏ qua bảng này'))),
          el('label', {}, 'Dòng tiêu đề', el('select', { name: 'headerRow' }, t.grid.slice(0, 12).map((_, i) => el('option', { value: String(i), selected: i === t.headerRow }, `Dòng ${i + 1}`))))),
        el('div', { class: 'table-wrap imp-grid-wrap' }, el('table', { class: 'table imp-grid' }, el('thead', {}, head), el('tbody', {}, body))),
        t.rowCount > shown.length ? el('p', { class: 'tiny muted' }, `Chỉ hiện ${shown.length}/${t.rowCount} dòng đầu để ghép cột.`) : null,
        globalsFields.length ? [el('p', { class: 'mb-0 mt-s' }, el('strong', {}, 'Giá trị chung cho cả bảng'), el('span', { class: 'small muted' }, ' – điền khi bảng không có cột này (vd cả bảng là hệ Cao đẳng)')),
          el('div', { class: 'imp-globals' }, globalsFields.map(([f, label]) => el('label', {}, label, el('input', { name: `g_${f}`, value: t.globals?.[f] || '', maxlength: '500' }))))] : null,
        el('div', { class: 'btn-row mt-s' }, el('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, 'Áp dụng cách ghép cột'), el('span', { class: 'small muted' }, 'Các dòng của bảng này sẽ được đọc lại theo cách ghép mới.'))));
  }

  function chip(f) {
    const cls = f.error ? 'imp-f imp-f--err' : f.old !== undefined ? 'imp-f imp-f--chg' : f.guess ? 'imp-f imp-f--guess' : 'imp-f';
    return el('span', { class: cls, title: f.guess ? 'Máy phải đoán – nên xem lại' : '' }, el('small', {}, `${f.label}: `),
      f.old !== undefined ? [el('s', {}, f.old), ' → '] : null, el('span', {}, String(f.value ?? '')));
  }
  function rowEditor(r, kinds) {
    return el('tr', { class: 'imp-edit-row' }, el('td', { colspan: '5' },
      el('form', { class: 'form panel', 'data-action': 'imp-edit-save', 'data-key': r.key },
        el('p', { class: 'small mb-0' }, el('strong', {}, `Sửa ${r.sheet} › dòng ${r.rowNo}`), ' – sửa ở đây không đổi file gốc, chỉ dùng cho lần nạp này.'),
        el('div', { class: 'imp-globals' }, Object.entries(kinds[r.kind].fields).map(([f, label]) => el('label', {}, label,
          f === 'answer' || f === 'description' ? el('textarea', { name: f, rows: '3' }, r.raw[f] || '') : el('input', { name: f, value: r.raw[f] || '' })))),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, 'Lưu và kiểm tra lại'), el('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-action': 'imp-edit-cancel' }, 'Hủy')))));
  }

  function visibleRows(rows) {
    const q = view.q.trim().toLowerCase();
    return rows.filter((r) => {
      if (view.filter === 'REVIEW' && !(r.review && !r.applied)) return false;
      if (!['ALL', 'REVIEW'].includes(view.filter) && r.action !== view.filter) return false;
      if (q && !`${r.title} ${r.fields.map((f) => `${f.value} ${f.old || ''}`).join(' ')} ${r.sheet}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderRows() {
    const box = $('#imp-rows');
    if (!box || !data) return;
    const rows = visibleRows(data.rows);
    const trs = [];
    for (const r of rows) {
      const can = !r.applied && (r.action === 'CREATE' || r.action === 'UPDATE');
      const [label, cls] = ACTION[r.action] || [r.action, ''];
      trs.push(el('tr', { class: `imp-row imp-row--${r.action.toLowerCase()}` },
        el('td', {}, el('input', { type: 'checkbox', 'data-action': 'imp-pick', 'data-key': r.key, checked: r.selected, disabled: !can, 'aria-label': `Chọn dòng ${r.rowNo}` })),
        el('td', { class: 'small' }, `${r.sheet} › dòng ${r.rowNo}`, el('div', { class: 'muted' }, r.kindLabel)),
        el('td', {}, el('strong', {}, r.title), el('div', { class: 'imp-fields' }, r.fields.map(chip))),
        el('td', { class: 'small' }, el('span', { class: `badge ${cls}` }, label), r.edited ? el('span', { class: 'badge badge--wait' }, ' Đã sửa tay') : null,
          r.appliedResult ? el('div', { class: 'tiny' }, r.appliedResult) : null,
          r.errors.length ? el('ul', { class: 'imp-notes imp-notes--err' }, r.errors.map((e) => el('li', {}, e))) : null,
          r.notes.length ? el('ul', { class: 'imp-notes' }, r.notes.map((n) => el('li', {}, n))) : null),
        el('td', {}, r.applied ? null : el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'imp-edit', 'data-key': r.key }, 'Sửa'))));
      if (view.editing === r.key) trs.push(rowEditor(r, data.kinds));
    }
    box.replaceChildren(el('div', { class: 'table-wrap' }, el('table', { class: 'table imp-rows' },
      el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Nguồn'), el('th', {}, 'Dữ liệu'), el('th', {}, 'Kết quả'), el('th', {}, ''))),
      el('tbody', {}, trs.length ? trs : el('tr', {}, el('td', { colspan: '5', class: 'muted' }, 'Không có dòng nào khớp bộ lọc'))))));
  }

  function bar() {
    const s = data.summary;
    return el('div', { class: 'imp-bar', id: 'imp-bar' },
      el('span', {}, el('strong', {}, `Đã chọn ${s.selected} dòng`), ` – ${s.selectedCreate} thêm mới, ${s.selectedUpdate} cập nhật`),
      el('span', { class: 'push-right' }),
      el('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-action': 'imp-refresh' }, 'So lại với dữ liệu mới nhất'),
      el('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-action': 'imp-discard' }, 'Xóa lô'),
      el('button', { type: 'button', class: 'btn btn--primary', 'data-action': 'imp-apply', disabled: !s.selected }, `Nạp ${s.selected} dòng`));
  }

  function renderBatch(root, d) {
    data = d;
    const b = d.batch;
    const s = d.summary;
    const st = STATUS[b.status] || [b.status, ''];
    root.replaceChildren(
      el('div', { class: 'imp-top' },
        el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'imp-back' }, '← Danh sách'),
        el('strong', {}, b.title), el('span', { class: `badge ${st[1]}` }, st[0]),
        el('span', { class: 'small muted' }, `${SOURCE[b.source] || b.source} · ${b.createdByName || ''} · ${admin.dt(b.createdAt)}`)),
      b.warnings?.length ? el('div', { class: 'warn-box imp-warn' }, b.warnings.map((w) => el('div', {}, w))) : null,
      b.tables.map((t, ti) => tablePanel(t, ti, d.kinds)),
      el('div', { class: 'imp-legend' },
        el('span', { class: 'imp-f imp-f--guess' }, 'Vàng: AI/máy phải đoán – nên xem lại'),
        el('span', { class: 'imp-f imp-f--err' }, 'Đỏ: lỗi – sửa mới nạp được'),
        el('span', { class: 'imp-f imp-f--chg' }, 'Xanh: giá trị thay đổi (cũ → mới)')),
      el('div', { class: 'imp-filters' },
        FILTERS.map(([k, label, cnt]) => el('button', { type: 'button', class: `chip${view.filter === k ? ' is-on' : ''}`, 'aria-pressed': String(view.filter === k), 'data-action': 'imp-filter', 'data-value': k }, `${label} (${s[cnt] || 0})`)),
        el('input', { type: 'search', id: 'imp-q', value: view.q, placeholder: 'Tìm trong các dòng...', 'aria-label': 'Tìm trong các dòng' })),
      el('div', { class: 'btn-row small' },
        el('button', { type: 'button', class: 'btn-link', 'data-action': 'imp-select-all' }, 'Chọn tất cả dòng hợp lệ'),
        el('button', { type: 'button', class: 'btn-link', 'data-action': 'imp-select-none' }, 'Bỏ chọn tất cả')),
      el('div', { id: 'imp-rows' }),
      bar());
    renderRows();
    $('#imp-q').addEventListener('input', (e) => { view.q = e.target.value; renderRows(); });
    root.querySelectorAll('form[data-action="imp-table"] select[name="kind"]').forEach((sel) => sel.addEventListener('change', async () => {
      const ti = sel.closest('form').dataset.t;
      try { renderBatch(tab(), await apiClient.put(`/api/admin/import/${batchId()}/tables/${ti}`, { kind: sel.value })); } catch (e) { toast(e.message, 'error'); }
    }));
  }

  async function update(promise, okMsg) {
    try { const d = await promise; renderBatch(tab(), d); if (okMsg) toast(okMsg, 'ok'); return d; } catch (e) { toast(e.message, 'error'); return null; }
  }
  async function created(promise) {
    try { const d = await promise; tab().dataset.impId = String(d.batch.id); view = { ...view, filter: 'ALL', q: '', editing: null }; renderBatch(tab(), d); toast('Đã đọc xong – kiểm tra rồi bấm Nạp', 'ok'); } catch (e) { toast(e.message, 'error'); }
  }

  actionDelegate.register({
    'imp-mode': (b) => { view.mode = b.dataset.mode; admin.reload(); },
    'imp-example': (b) => { const ta = b.closest('form').text; ta.value = b.dataset.text; ta.focus(); },
    'imp-open': (b) => open(b.dataset.id),
    'imp-back': () => open(null),
    async 'imp-upload'(f) {
      const fd = new FormData(f);
      const btn = f.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'Đang đọc file…';
      try {
        const res = await apiClient.raw('POST', '/api/admin/import/file', fd);
        await created(res.json ? res.json() : Promise.resolve(res));
      } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; btn.textContent = 'Tải lên và xem trước'; }
    },
    async 'imp-paste'(f) { await created(apiClient.post('/api/admin/import/paste', { text: f.text.value, title: f.title.value || undefined })); },
    async 'imp-command'(f) {
      const btn = f.querySelector('button[type="submit"]'); btn.disabled = true; btn.textContent = 'AI đang đọc yêu cầu…';
      try { await created(apiClient.post('/api/admin/import/command', { text: f.text.value })); } finally { btn.disabled = false; btn.textContent = 'Lập danh sách thay đổi'; }
    },
    async 'imp-table'(f) {
      const mapping = {};
      f.querySelectorAll('select[data-col]').forEach((s) => { if (s.value) mapping[s.dataset.col] = s.value; });
      const globals = {};
      f.querySelectorAll('input[name^="g_"]').forEach((i) => { globals[i.name.slice(2)] = i.value; });
      await update(apiClient.put(`/api/admin/import/${batchId()}/tables/${f.dataset.t}`, { headerRow: Number(f.headerRow.value), mapping, globals }), 'Đã đọc lại bảng theo cách ghép mới');
    },
    'imp-filter': (b) => { view.filter = b.dataset.value; renderBatch(tab(), data); },
    async 'imp-pick'(cb) {
      await update(apiClient.put(`/api/admin/import/${batchId()}/rows`, { keys: [cb.dataset.key], selected: cb.checked }));
    },
    async 'imp-select-all'() {
      const keys = data.rows.filter((r) => !r.applied && (r.action === 'CREATE' || r.action === 'UPDATE')).map((r) => r.key);
      await update(apiClient.put(`/api/admin/import/${batchId()}/rows`, { keys, selected: true }));
    },
    async 'imp-select-none'() { await update(apiClient.put(`/api/admin/import/${batchId()}/rows`, { keys: data.rows.map((r) => r.key), selected: false })); },
    'imp-edit': (b) => { view.editing = view.editing === b.dataset.key ? null : b.dataset.key; renderRows(); },
    'imp-edit-cancel': () => { view.editing = null; renderRows(); },
    async 'imp-edit-save'(f) {
      const edits = Object.fromEntries(new FormData(f));
      view.editing = null;
      await update(apiClient.put(`/api/admin/import/${batchId()}/rows`, { key: f.dataset.key, edits }), 'Đã sửa dòng – đã kiểm tra lại');
    },
    async 'imp-refresh'() { await update(apiClient.get(`/api/admin/import/${batchId()}`), 'Đã so lại với dữ liệu mới nhất'); },
    async 'imp-discard'() {
      if (!(await confirmDialog('Xóa lô này? Dữ liệu đã nạp vẫn giữ nguyên, chỉ bỏ bảng xem trước.', { okText: 'Xóa lô', danger: true }))) return;
      try { await apiClient.del(`/api/admin/import/${batchId()}`); toast('Đã xóa lô', 'ok'); open(null); } catch (e) { toast(e.message, 'error'); }
    },
    async 'imp-apply'(b) {
      const s = data.summary;
      if (!(await confirmDialog(`Nạp ${s.selected} dòng (${s.selectedCreate} thêm mới, ${s.selectedUpdate} cập nhật) vào dữ liệu thật? Mỗi thay đổi được ghi nhật ký và lưu bản cũ để khôi phục.`, { okText: `Nạp ${s.selected} dòng` }))) return;
      b.disabled = true;
      const d = await update(apiClient.post(`/api/admin/import/${batchId()}/apply`, {}));
      if (d) toast(d.failed ? `Đã nạp ${d.ok} dòng, ${d.failed} dòng lỗi – xem cột Kết quả` : `Đã nạp ${d.ok} dòng`, d.failed ? 'error' : 'ok');
      hht.resetMeta?.();
    },
  });
})();
