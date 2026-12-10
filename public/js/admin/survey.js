/**
 * Tab "Câu hỏi khảo sát" (SITE_CONTENT): sửa bảng hỏi gợi ý ngành 2 tầng – tiêu đề tầng, chữ câu hỏi, gợi ý, nhãn lựa chọn,
 * ẩn/hiện; thêm nội dung "muốn thầy/cô tư vấn" kèm câu hỏi gửi trợ lý. Mã lựa chọn (dùng để chấm điểm) không đổi.
 * Lựa chọn "lĩnh vực" lấy tự động theo khoa, "trình độ" theo danh mục hệ – ở đây chỉ đổi nhãn hiển thị / ẩn.
 */
(function () {
  'use strict';
  let survey = null;
  let preview = null;

  function qEditor(tier, q) {
    const opts = q.dynamic ? (preview[tier].questions.find((x) => x.id === q.id)?.options || []).filter((o) => o.value !== 'ANY')
      .map((o) => ({ value: o.value, label: q.overrides?.[o.value]?.label || '', active: q.overrides?.[o.value]?.active !== false, auto: o.label }))
      : q.options;
    return el('div', { class: 'survey-edit-q', 'data-tier': tier, 'data-q': q.id },
      el('div', { class: 'form-grid' },
        el('label', {}, 'Câu hỏi', el('input', { 'data-f': 'text', value: q.text, maxlength: '300' })),
        el('label', {}, 'Gợi ý dưới câu hỏi', el('input', { 'data-f': 'hint', value: q.hint || '', maxlength: '400' }))),
      q.id !== 'education' ? el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-f': 'hidden', checked: Boolean(q.hidden) }), 'Ẩn câu hỏi này') : null,
      q.dynamic ? el('p', { class: 'hint' }, q.dynamic === 'faculties' ? 'Lựa chọn tự lấy theo danh sách khoa có ngành đang tuyển. Nhập nhãn khác nếu muốn gọi tên lĩnh vực dễ hiểu hơn (vd "Máy tính – CNTT").' : 'Lựa chọn tự lấy theo danh mục hệ tuyển sinh (kèm thời gian học).') : null,
      el('div', { class: 'opts' }, opts.map((o) => el('div', { class: 'opt-edit', 'data-value': o.value },
        el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-o': 'active', checked: o.active !== false, disabled: q.id === 'education' }), 'Hiện'),
        el('input', { 'data-o': 'label', value: o.label || '', placeholder: o.auto || '', maxlength: '150', 'aria-label': 'Nhãn lựa chọn' }),
        q.id === 'consultTopics' ? el('input', { 'data-o': 'question', value: o.question || '', maxlength: '300', placeholder: survey.__topicQ?.[o.value] || 'Câu hỏi gửi trợ lý ({major} = tên ngành)', 'aria-label': 'Câu hỏi gửi trợ lý' })
          : el('span', { class: 'tiny muted' }, o.value)))),
      q.id === 'consultTopics' ? el('button', { type: 'button', class: 'btn btn--sm mt-xs', 'data-action': 'survey-add-topic' }, '+ Thêm nội dung tư vấn') : null);
  }

  function collect(root) {
    const out = { tier1: { questions: [] }, tier2: { questions: [] } };
    for (const tier of ['tier1', 'tier2']) {
      out[tier].title = $(`[data-tier-title="${tier}"]`, root).value;
      out[tier].intro = $(`[data-tier-intro="${tier}"]`, root).value;
    }
    for (const box of $$('.survey-edit-q', root)) {
      const q = { id: box.dataset.q, text: $('[data-f="text"]', box).value, hint: $('[data-f="hint"]', box).value, hidden: $('[data-f="hidden"]', box)?.checked || false, options: [] };
      for (const o of $$('.opt-edit', box)) {
        q.options.push({ value: o.dataset.value, label: $('[data-o="label"]', o).value, active: $('[data-o="active"]', o).checked, question: $('[data-o="question"]', o)?.value });
      }
      out[box.dataset.tier].questions.push(q);
    }
    return out;
  }

  admin.register({
    id: 'survey', title: 'Câu hỏi khảo sát', perm: 'SITE_CONTENT', events: [],
    async render(root) {
      const r = await apiClient.get('/api/admin/survey');
      survey = r.survey; preview = r.preview; survey.__topicQ = r.preview.topicQuestions;
      root.replaceChildren(
        el('p', { class: 'small' }, 'Bảng hỏi trang Gợi ý ngành theo 2 tầng: Tầng 1 định hướng ngành, Tầng 2 tư vấn chốt ngành. Sửa chữ, ẩn lựa chọn không dùng; điểm phù hợp do hệ thống tính từ dữ liệu ngành (lĩnh vực = khoa, môn thế mạnh, môi trường làm việc, thu nhập, tuyển dụng ngay – nhập ở tab Ngành học › Giới thiệu chi tiết).'),
        el('form', { class: 'form', 'data-action': 'survey-save' },
          ['tier1', 'tier2'].map((tier) => el('section', { class: 'panel mb-m' },
            el('div', { class: 'form-grid' },
              el('label', {}, 'Tên tầng', el('input', { 'data-tier-title': tier, value: survey[tier].title, maxlength: '150' })),
              el('label', {}, 'Lời dẫn', el('input', { 'data-tier-intro': tier, value: survey[tier].intro || '', maxlength: '500' }))),
            survey[tier].questions.map((q) => qEditor(tier, q)))),
          el('div', { class: 'btn-row' }, el('button', { class: 'btn btn--primary', type: 'submit' }, 'Lưu bảng hỏi'),
            el('a', { class: 'btn', href: '/goi-y-nganh.html', target: '_blank', rel: 'noopener' }, 'Xem trang Gợi ý ngành ↗'),
            el('button', { class: 'btn btn--ghost push-right', type: 'button', 'data-action': 'survey-reset' }, 'Khôi phục bảng hỏi mặc định'))));
    },
  });

  actionDelegate.register({
    'survey-add-topic'(b) {
      const box = b.closest('.survey-edit-q');
      const value = `C_${Date.now().toString(36).toUpperCase().slice(-6)}`;
      $('.opts', box).append(el('div', { class: 'opt-edit', 'data-value': value },
        el('label', { class: 'check small' }, el('input', { type: 'checkbox', 'data-o': 'active', checked: true }), 'Hiện'),
        el('input', { 'data-o': 'label', placeholder: 'vd: Đồng phục, trang phục', maxlength: '150' }),
        el('input', { 'data-o': 'question', placeholder: 'Câu hỏi gửi trợ lý, vd: Đồng phục ngành {major} bao nhiêu tiền?', maxlength: '300' })));
    },
    async 'survey-save'(form) {
      try { await apiClient.put('/api/admin/survey', { survey: collect(form) }); toast('Đã lưu bảng hỏi', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
    async 'survey-reset'() {
      if (!(await confirmDialog('Khôi phục toàn bộ câu hỏi khảo sát về mặc định?', { okText: 'Khôi phục', danger: true }))) return;
      try { await apiClient.del('/api/admin/survey'); toast('Đã khôi phục', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); }
    },
  });
})();
