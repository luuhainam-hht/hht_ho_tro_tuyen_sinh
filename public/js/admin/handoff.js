(function () {
  'use strict';
  const CHANNEL = { CHAT: 'Từ trợ lý', CONTACT: 'Trang Liên hệ', RECOMMEND: 'Khảo sát' };
  const STATUS = { NEW: ['Mới', 'badge--stop'], ASSIGNED: ['Đang xử lý', 'badge--wait'], ANSWERED: ['Đã trả lời', 'badge--go'], CLOSED: ['Đã đóng', ''] };

  async function refreshBadge() {
    if (!admin.can('HANDOFF')) return;
    try { const { items } = await apiClient.get('/api/admin/handoffs?status=NEW'); admin.setBadge('handoff', items.length); } catch { /* bỏ qua */ }
  }
  admin.onRefresh('handoff', (type) => { if (type.startsWith('HANDOFF')) refreshBadge(); });
  setTimeout(refreshBadge, 1500);

  admin.register({
    id: 'handoff', title: 'Câu hỏi chờ cán bộ', perm: 'HANDOFF', events: ['HANDOFF_CREATED', 'HANDOFF_UPDATED'],
    async render(root) {
      const status = root.dataset.status || '';
      const mine = root.dataset.mine === '1';
      const q = new URLSearchParams(Object.entries({ status, mine: mine ? '1' : '' }).filter(([, v]) => v));
      const { items } = await apiClient.get(`/api/admin/handoffs?${q}`);
      refreshBadge();
      root.replaceChildren(
        el('div', { class: 'toolbar' }, ['', 'NEW', 'ASSIGNED', 'ANSWERED', 'CLOSED'].map((s) => el('button', { class: `btn btn--sm ${s === status ? 'btn--primary' : ''}`, 'data-action': 'handoff-filter', 'data-value': s }, s ? STATUS[s][0] : 'Tất cả')),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', 'data-action': 'handoff-mine', checked: mine }), 'Chỉ yêu cầu giao cho tôi'),
          admin.can('CONSULT_MANAGE') ? el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'tab', 'data-tab': 'consult' }, 'Phân công tư vấn →') : null),
        admin.table(['Thời gian', 'Câu hỏi', 'Liên hệ', 'Cán bộ phụ trách', 'Trạng thái', ''], items.map((h) => el('tr', {},
          el('td', {}, admin.dt(h.created_at), el('div', { class: 'tiny muted' }, CHANNEL[h.channel] || '')),
          el('td', {}, h.question.slice(0, 160), h.level || h.major_name ? el('div', { class: 'tiny muted' }, [h.level ? `Hệ ${hht.LEVEL_SHORT[h.level] || h.level}` : null, h.major_name ? `Ngành ${h.major_name}` : null].filter(Boolean).join(' · ')) : null),
          el('td', { class: 'small' }, [h.contact_name, h.contact_phone, h.contact_email].filter(Boolean).join(' · ')),
          el('td', { class: 'small' }, h.card_name || h.assigned_to_name || el('span', { class: 'muted' }, 'Chưa phân công'),
            h.requested_card_name && h.requested_card_name !== h.card_name ? el('div', { class: 'tiny muted' }, `Thí sinh chọn: ${h.requested_card_name}`) : null,
            h.assign_note ? el('div', { class: 'tiny muted' }, h.assign_note) : null),
          el('td', {}, el('span', { class: `badge ${STATUS[h.status][1]}` }, STATUS[h.status][0])),
          el('td', {}, el('button', { class: 'btn btn--sm', 'data-action': 'handoff-open', 'data-id': h.id }, 'Mở')))), 'Không có câu hỏi nào'),
        el('div', { id: 'handoff-detail' }));
    },
  });

  async function openDetail(id) {
    const h = await apiClient.get(`/api/admin/handoffs/${id}`);
    const box = $('#handoff-detail');
    box.replaceChildren(el('section', { class: 'panel mt-m' },
      el('h3', {}, `Yêu cầu #${h.id}`),
      el('p', {}, el('strong', {}, 'Câu hỏi: '), h.question),
      el('p', { class: 'small' }, `Liên hệ: ${[h.contact_name, h.contact_phone, h.contact_email].filter(Boolean).join(' · ')}`,
        h.contact_phone ? [' · ', el('a', { href: `tel:${h.contact_phone}` }, 'Gọi'), ' · ', el('a', { href: `https://zalo.me/${h.contact_phone}`, target: '_blank', rel: 'noopener' }, 'Zalo')] : null),
      h.card_name || h.level || h.major_name ? el('p', { class: 'small muted' }, [h.card_name ? `Cán bộ: ${h.card_name}` : null, h.level ? `Hệ: ${hht.LEVEL_SHORT[h.level] || h.level}` : null, h.major_name ? `Ngành: ${h.major_name}` : null, h.assign_note].filter(Boolean).join(' · ')) : null,
      admin.can('CONSULT_MANAGE') && (h.status === 'NEW' || h.status === 'ASSIGNED') ? el('div', { class: 'btn-row', id: 'handoff-assign-box', 'data-id': h.id }) : null,
      h.context.length ? [el('h3', {}, 'Hội thoại trước đó'), el('div', { class: 'chat-log' }, h.context.map((m) => el('div', { class: `msg ${m.role === 'USER' ? 'msg--user' : 'msg--bot'}` }, m.content)))] : null,
      h.status === 'ANSWERED' || h.status === 'CLOSED'
        ? [el('p', {}, el('strong', {}, 'Đã trả lời: '), h.answer || '—'),
          el('div', { class: 'btn-row' },
            h.status === 'ANSWERED' ? el('button', { class: 'btn btn--sm', 'data-action': 'handoff-close', 'data-id': h.id }, 'Đóng yêu cầu') : null,
            h.answer && !h.faq_id ? el('button', { class: 'btn btn--sm btn--tag', 'data-action': 'handoff-promote', 'data-id': h.id }, 'Đưa vào FAQ (chờ duyệt)') : el('span', { class: 'small muted' }, h.faq_id ? 'Đã đưa vào FAQ' : ''))]
        : el('form', { class: 'form', 'data-action': 'handoff-answer', 'data-id': h.id },
          el('label', {}, 'Nội dung đã trả lời thí sinh (lưu để thống kê và tạo FAQ)', el('textarea', { name: 'answer', rows: '4', required: true })),
          el('div', { class: 'btn-row' },
            h.status === 'NEW' ? el('button', { type: 'button', class: 'btn btn--sm', 'data-action': 'handoff-assign', 'data-id': h.id }, 'Nhận xử lý') : null,
            el('button', { type: 'submit', class: 'btn btn--sm btn--primary' }, 'Lưu câu trả lời'),
            el('button', { type: 'button', class: 'btn btn--sm btn--ghost', 'data-action': 'handoff-close', 'data-id': h.id }, 'Đóng (trùng/không hợp lệ)')))));
    box.scrollIntoView({ behavior: 'smooth' });
    const ab = $('#handoff-assign-box');
    if (ab) {
      const { advisors } = await apiClient.get('/api/admin/consult');
      ab.replaceChildren(el('label', {}, 'Giao cho cán bộ ', el('select', { id: 'handoff-card' }, advisors.filter((a) => a.consultEnabled).map((a) => el('option', { value: a.id, selected: a.id === Number(h.contact_card_id) }, `${a.fullName} (${a.load}/${a.consultCapacity})`)))),
        el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'handoff-give', 'data-id': h.id }, 'Giao'));
    }
  }

  const act = (path, body) => apiClient.post(path, body).then(() => { toast('Đã cập nhật', 'ok'); admin.reload(); }).catch((e) => toast(e.message, 'error'));
  actionDelegate.register({
    'handoff-filter': (b) => { $('#tab').dataset.status = b.dataset.value; admin.reload(); },
    'handoff-mine': (c) => { $('#tab').dataset.mine = c.checked ? '1' : ''; admin.reload(); },
    'handoff-give': (b) => act(`/api/admin/consult/requests/${b.dataset.id}/assign`, { cardId: Number($('#handoff-card').value) }),
    'handoff-open': (b) => openDetail(b.dataset.id).catch((e) => toast(e.message, 'error')),
    'handoff-assign': (b) => act(`/api/admin/handoffs/${b.dataset.id}/assign`, {}),
    'handoff-answer': (f) => act(`/api/admin/handoffs/${f.dataset.id}/answer`, { answer: f.answer.value }),
    'handoff-close': (b) => act(`/api/admin/handoffs/${b.dataset.id}/close`, {}),
    'handoff-promote': (b) => act(`/api/admin/handoffs/${b.dataset.id}/promote`, {}),
  });
})();
