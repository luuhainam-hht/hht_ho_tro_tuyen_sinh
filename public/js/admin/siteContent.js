/**
 * Khung "Câu hỏi nhanh ở trang chủ" (SITE_CONTENT – Phòng Tuyển sinh, Quản trị), hiện ở đầu tab Hỏi đáp (FAQ).
 * Câu hỏi nhanh dưới ô hỏi tự lấy theo câu thí sinh hỏi nhiều (popularQuestionService): xem xếp hạng, ẩn câu
 * không phù hợp, chọn chế độ / số câu, sửa các câu nhập tay dùng để bù khi chưa đủ dữ liệu hoặc để ghim.
 * (Tab "Nội dung trang web" đã bỏ theo yêu cầu: chữ trên các trang công khai giữ mặc định trong code.)
 */
(function () {
  'use strict';
  const SRC = { FAQ: 'Hỏi đáp đã duyệt', CHAT: 'Thí sinh tự gõ', PINNED: 'Nhập tay' };
  const MODE = { AUTO: 'Tự động: câu hỏi nhiều nhất (bù bằng câu nhập tay khi chưa đủ)', MIXED: 'Câu nhập tay đứng trước, rồi tới câu hỏi nhiều', MANUAL: 'Chỉ câu nhập tay' };
  let hiddenList = [];
  let manualInitial = '';

  async function popularPanel() {
    const [p, sc] = await Promise.all([apiClient.get('/api/admin/popular-questions'), apiClient.get('/api/admin/site-content')]);
    hiddenList = p.hiddenList || [];
    const chips = sc.items.find((i) => i.key === 'home.hero.chips');
    manualInitial = chips?.value || '';
    return el('details', { class: 'panel settings mb-m', id: 'popular-panel', open: true },
      el('summary', {}, el('strong', {}, 'Câu hỏi nhanh ở trang chủ'), el('span', { class: 'small muted' }, ` – đang hiện: ${p.preview.map((x) => x.question).join(' · ') || 'chưa có'}`)),
      el('p', { class: 'small muted' }, `Tự cập nhật theo câu thí sinh hỏi nhiều trong ${p.days} ngày gần nhất. Câu khớp Hỏi đáp đã duyệt hiện đúng câu hỏi chuẩn; câu thí sinh tự gõ chỉ hiện khi ít nhất ${p.minSessions} người khác nhau hỏi, đã được trả lời và không chứa thông tin cá nhân. Câu nào không muốn hiện thì bấm "Ẩn".`),
      el('form', { class: 'form', 'data-action': 'popular-save' },
        el('div', { class: 'admin-form-grid-3' },
          el('label', {}, 'Cách chọn câu hỏi', el('select', { name: 'mode' }, Object.entries(MODE).map(([k, v]) => el('option', { value: k, selected: k === p.mode }, v)))),
          el('label', {}, 'Số câu hiện', el('input', { name: 'count', type: 'number', min: '1', max: '10', value: p.count })),
          el('label', {}, 'Tính trong (ngày)', el('input', { name: 'days', type: 'number', min: '1', max: '365', value: p.days }))),
        el('label', {}, 'Câu nhập tay (mỗi dòng một câu – dùng khi chưa đủ dữ liệu hoặc để ghim)',
          el('textarea', { name: 'manual', rows: '4', maxlength: '3000', placeholder: chips?.defaultValue || '' }, manualInitial)),
        el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--sm btn--primary', type: 'submit' }, 'Lưu'))),
      p.items.length ? admin.table(['Câu hỏi được hỏi nhiều', 'Số người hỏi', 'Nguồn', ''], p.items.slice(0, 20).map((x) => el('tr', { class: x.hidden ? 'muted' : '' },
        el('td', {}, x.question), el('td', {}, String(x.sessions)), el('td', { class: 'small' }, SRC[x.source] || x.source),
        el('td', {}, el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'popular-toggle', 'data-q': x.question, 'data-hidden': String(x.hidden) }, x.hidden ? 'Hiện lại' : 'Ẩn')))))
        : el('p', { class: 'note small' }, 'Chưa đủ dữ liệu câu hỏi – trang chủ đang dùng câu nhập tay ở trên.'),
      hiddenList.length ? el('p', { class: 'small muted' }, `Đang ẩn ${hiddenList.length} câu. `, el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'popular-unhide-all' }, 'Hiện lại tất cả')) : null);
  }
  admin.popularPanel = popularPanel;

  actionDelegate.register({
    async 'popular-save'(f) {
      try {
        await apiClient.put('/api/admin/popular-questions', { mode: f.mode.value, count: Number(f.count.value), days: Number(f.days.value) });
        if (f.manual.value.trim() !== manualInitial.trim()) await apiClient.put('/api/admin/site-content', { entries: { 'home.hero.chips': f.manual.value } });
        toast('Đã lưu', 'ok'); admin.reload();
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'popular-toggle'(b) {
      const q = b.dataset.q;
      const hidden = b.dataset.hidden === 'true' ? hiddenList.filter((x) => x.trim().toLowerCase() !== q.trim().toLowerCase()) : [...hiddenList, q];
      try { await apiClient.put('/api/admin/popular-questions', { hidden }); toast(b.dataset.hidden === 'true' ? 'Đã hiện lại câu hỏi' : 'Đã ẩn câu hỏi', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'popular-unhide-all'() {
      try { await apiClient.put('/api/admin/popular-questions', { hidden: [] }); toast('Đã hiện lại tất cả', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
