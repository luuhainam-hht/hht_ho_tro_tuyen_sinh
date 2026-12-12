/**
 * Tab "Sao lưu & lịch sử":
 *   - Sao lưu toàn bộ dữ liệu (Quản trị hệ thống): tải file, gửi thử qua Telegram, xem lần sao lưu gần nhất;
 *   - Lịch sử thay đổi: bản cũ của ngành, hệ, hồ sơ, kinh phí, hỏi đáp, tin tức, thẻ cán bộ… + nút Khôi phục;
 *   - Nhật ký tin Zalo/SMS: số tin trong tháng (đối soát phí), tin lỗi, tra theo số điện thoại.
 */
(function () {
  'use strict';

  const TABLE_VI = {
    majors: 'Ngành học', major_programs: 'Thông tin tuyển sinh theo hệ', admission_levels: 'Hệ đào tạo', admission_items: 'Hồ sơ / hướng dẫn',
    enrollment_fee_items: 'Kinh phí nhập học', faq_entries: 'Hỏi đáp', news_posts: 'Tin tức', site_contents: 'Chữ trên trang', contact_cards: 'Thẻ cán bộ tư vấn',
    recommend_questions: 'Câu hỏi khảo sát', holidays: 'Ngày nghỉ', admission_events: 'Sự kiện tuyển sinh', faculty_profiles: 'Hồ sơ khoa', tracking_links: 'Mã QR theo kênh',
  };
  /** Tên cột -> tiếng Việt (cột không có trong bảng thì hiện nguyên tên). */
  const COL_VI = {
    abbr: 'Tên viết tắt', admission_methods: 'Phương thức xét tuyển', amount: 'Số tiền', amount_text: 'Số tiền (chữ)', answer: 'Câu trả lời', applies_to: 'Áp dụng cho',
    audience: 'Đối tượng', body: 'Nội dung', capacity: 'Số chỗ', career_paths: 'Cơ hội việc làm', category: 'Nhóm', code: 'Mã', condition: 'Điều kiện',
    consult_capacity: 'Số người tư vấn tối đa', consult_enabled: 'Nhận tư vấn', consult_levels: 'Hệ tư vấn', consult_share: 'Cho san sẻ', copy_type: 'Loại bản',
    cover_media_id: 'Ảnh bìa', curriculum: 'Chương trình học', date_from: 'Từ ngày', date_to: 'Đến ngày', day: 'Ngày', description: 'Mô tả', detail: 'Chi tiết',
    duration: 'Thời gian học', education_levels: 'Trình độ đầu vào', email: 'Email', ends_at: 'Kết thúc', enterprise_support: 'Hỗ trợ doanh nghiệp',
    facilities: 'Cơ sở vật chất', faculty: 'Khoa', full_name: 'Họ tên', gallery: 'Thư viện ảnh', highlights: 'Điểm nổi bật', in_tuition: 'Tính vào học phí',
    internal_note: 'Ghi chú nội bộ', intro: 'Giới thiệu', is_active: 'Đang tuyển', is_mandatory: 'Bắt buộc', is_pinned: 'Ghim', is_visible: 'Hiển thị',
    job_placement: 'Tuyển dụng ngay', key: 'Khóa', kind: 'Loại', level: 'Hệ', levels: 'Các hệ', location: 'Địa điểm', major_code: 'Mã ngành', methods: 'Phương thức',
    name: 'Tên', next_levels: 'Học tiếp lên', note: 'Ghi chú', occupation_code: 'Mã nghề', order_no: 'Thứ tự', phone: 'Số điện thoại', position: 'Chức vụ',
    published_at: 'Ngày đăng', quantity: 'Số lượng', question: 'Câu hỏi', quota: 'Chỉ tiêu', quota_cs1: 'Chỉ tiêu CS1', quota_cs2: 'Chỉ tiêu CS2', quota_cs3: 'Chỉ tiêu CS3',
    quota_9plus_cs1: 'Chỉ tiêu 9+ CS1', quota_9plus_cs2: 'Chỉ tiêu 9+ CS2', reason: 'Lý do', roadmap_duration: 'Thời gian (sơ đồ)', roadmap_note: 'Ghi chú (sơ đồ)',
    roadmap_steps: 'Các mốc (sơ đồ)', salary_max: 'Thu nhập tối đa', salary_min: 'Thu nhập tối thiểu', short_name: 'Tên ngắn', skills: 'Kỹ năng', slug: 'Đường dẫn',
    starts_at: 'Bắt đầu', state_support: 'Hỗ trợ Nhà nước', status: 'Trạng thái', study_content: 'Nội dung học', summary: 'Tóm tắt', support_custom: 'Hỗ trợ (ghi riêng)',
    support_levels: 'Hệ được hỗ trợ', support_mode: 'Cách ghi hỗ trợ', text: 'Nội dung', title: 'Tiêu đề', topic: 'Chủ đề', training_forms: 'Hình thức đào tạo',
    tuition_max: 'Học phí tối đa', tuition_min: 'Học phí tối thiểu', tuition_note: 'Ghi chú học phí', tuition_per_month_max: 'Học phí/tháng cao nhất',
    tuition_per_month_min: 'Học phí/tháng thấp nhất', university_path: 'Liên thông Đại học', value: 'Giá trị', zalo_phone: 'Số Zalo', admission_year: 'Năm tuyển sinh', founded: 'Ngày thành lập', website_url: 'Trang khoa', orientations: 'Định hướng phát triển', achievements: 'Thành tích', people: 'Ban chủ nhiệm, giảng viên',
  };
  const colVi = (k) => COL_VI[k] || k;
  const PURPOSE_VI = { 'mã OTP': 'Mã OTP', 'nhắc lịch': 'Nhắc lịch hẹn', OTP: 'Mã OTP' };
  /** Tên dễ đọc của dòng dữ liệu cũ (tên ngành, câu hỏi, tiêu đề tin…). */
  const labelOf = (r) => {
    const d = r.old_data || {};
    return d.name || d.title || d.question || d.full_name || d.short_name || d.key || d.text
      || (d.major_code && d.level ? `Ngành ${d.major_code} – hệ ${d.level}` : null) || (d.day ? `Ngày ${d.day}` : null) || r.row_key;
  };
  const short = (x) => {
    const s = typeof x === 'string' ? x : JSON.stringify(x);
    return s && s.length > 140 ? `${s.slice(0, 140)}…` : s ?? '';
  };

  async function backupPanel() {
    if (!admin.can('BACKUP')) return null;
    let info = null;
    try { info = await apiClient.get('/api/admin/archive/backup/info'); } catch { /* bỏ qua */ }
    const last = info?.last;
    return el('section', { class: 'panel' }, el('h3', {}, 'Sao lưu toàn bộ dữ liệu'),
      el('p', { class: 'small' }, 'File chứa ngành, hệ, hồ sơ, kinh phí, hỏi đáp, tin tức, lịch hẹn, đăng ký xét tuyển, tài khoản, cấu hình… (không gồm phiên đăng nhập và mã OTP). ',
        'Mỗi đêm khoảng 2h30 hệ thống tự gửi một bản đã mã hóa vào nhóm Telegram cảnh báo.'),
      last ? el('p', { class: 'small' }, `Lần gần nhất: ${admin.dt(last.at)} · ${last.tables} bảng · ${Number(last.rows).toLocaleString('vi-VN')} dòng · ${Math.ceil(last.bytes / 1024)} KB · `,
        last.sent ? el('span', { class: 'badge badge--go' }, 'Đã gửi Telegram') : el('span', { class: 'badge badge--warn', title: last.error || '' }, last.error ? 'Chưa gửi được Telegram' : 'Chỉ lưu thông tin')) : el('p', { class: 'small muted' }, 'Chưa có lần sao lưu nào.'),
      last?.error ? el('p', { class: 'tiny muted' }, last.error) : null,
      last?.warning ? el('p', { class: 'note small' }, `⚠️ ${last.warning}`) : null,
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn btn--sm btn--primary', 'data-action': 'bk-download', 'data-media': '1' }, 'Tải bản đầy đủ (.json.gz)'),
        el('button', { class: 'btn btn--sm', 'data-action': 'bk-download', 'data-media': '0', title: 'Không gồm ảnh ngành/tin/cán bộ – nhẹ hơn nhiều; khôi phục bản này giữ nguyên ảnh đang có' }, 'Tải bản không kèm ảnh'),
        el('button', { class: 'btn btn--sm', 'data-action': 'bk-telegram', disabled: !info?.telegramReady }, 'Gửi bản sao lưu qua Telegram ngay')),
      el('p', { class: 'tiny muted mt-s' }, 'Khôi phục trên máy có mã nguồn: node scripts/backup-restore.js restore <file.json.gz> --yes (ghi đè toàn bộ dữ liệu). File nhận qua Telegram cần giải mã trước: node scripts/backup-restore.js decrypt <file.enc>.'));
  }

  async function revisionsPanel(root) {
    const q = new URLSearchParams(Object.entries({ table: root.dataset.revTable || '', key: root.dataset.revKey || '', size: '80' }).filter(([, x]) => x));
    const data = await apiClient.get(`/api/admin/archive/revisions?${q}`);
    const canRestore = admin.can('REVISION_RESTORE');
    return el('section', { class: 'panel mt-m' }, el('h3', {}, 'Lịch sử thay đổi & khôi phục'),
      el('p', { class: 'small muted' }, 'Mỗi lần sửa hoặc xóa, hệ thống giữ lại bản trước đó. Bấm "Khôi phục" để đưa dữ liệu về bản này (lần khôi phục cũng được lưu, nên hoàn tác được).'),
      el('form', { class: 'toolbar', 'data-action': 'rev-filter' },
        el('label', {}, 'Loại dữ liệu', el('select', { name: 'table' }, el('option', { value: '' }, 'Tất cả'),
          data.tables.map((t) => el('option', { value: t, selected: t === root.dataset.revTable }, TABLE_VI[t] || t)))),
        el('label', {}, 'Mã / số dòng', el('input', { name: 'key', value: root.dataset.revKey || '', placeholder: 'VD: 6480202', maxlength: '100' })),
        el('button', { class: 'btn btn--sm', type: 'submit' }, 'Lọc')),
      admin.table(['Lúc', 'Dữ liệu', 'Thao tác', 'Trường đã đổi', ''], data.items.map((r) => el('tr', {},
        el('td', { class: 'small nowrap' }, admin.dt(r.created_at)),
        el('td', {}, el('strong', {}, short(labelOf(r))), el('div', { class: 'tiny muted' }, `${TABLE_VI[r.table_name] || r.table_name} · ${r.row_key}`)),
        el('td', {}, r.op === 'DELETE' ? el('span', { class: 'badge badge--stop' }, 'Đã xóa') : el('span', { class: 'badge' }, 'Đã sửa')),
        el('td', { class: 'small' }, r.op === 'DELETE' ? el('span', { class: 'muted' }, 'cả dòng') : el('details', {}, el('summary', {}, (r.changed || []).map(colVi).join(', ') || '—'),
          el('ul', { class: 'diff-list' }, (r.changed || []).map((k) => el('li', {}, el('strong', {}, colVi(k)), ': ',
            el('span', { class: 'diff-old' }, short(r.old_data?.[k]) || '(trống)'), r.new_data ? [' → ', el('span', { class: 'diff-new' }, short(r.new_data[k]) || '(trống)')] : null))))),
        el('td', {}, canRestore ? el('button', { class: 'btn btn--sm', 'data-action': 'rev-restore', 'data-id': r.id, 'data-label': short(labelOf(r)) }, 'Khôi phục') : null))), 'Chưa có thay đổi nào được lưu'));
  }

  async function messagesPanel(root) {
    const q = new URLSearchParams(Object.entries({ status: root.dataset.msgStatus || '', channel: root.dataset.msgChannel || '', phone: root.dataset.msgPhone || '' }).filter(([, x]) => x));
    const data = await apiClient.get(`/api/admin/archive/messages?${q}`);
    const sum = (f) => data.thisMonth.filter(f).reduce((a, x) => a + x.n, 0);
    return el('section', { class: 'panel mt-m' }, el('h3', {}, 'Nhật ký tin Zalo / SMS'),
      el('div', { class: 'kpis' },
        el('div', { class: 'kpi' }, el('span', {}, 'Tin Zalo tháng này'), el('strong', {}, String(sum((x) => x.channel === 'ZALO' && x.status === 'SENT')))),
        el('div', { class: 'kpi' }, el('span', {}, 'Tin SMS tháng này'), el('strong', {}, String(sum((x) => x.channel === 'SMS' && x.status === 'SENT')))),
        el('div', { class: 'kpi' }, el('span', {}, 'Tin lỗi tháng này'), el('strong', {}, String(sum((x) => x.status === 'FAILED'))))),
      data.thisMonth.length ? el('p', { class: 'small' }, 'Theo mục đích: ', data.thisMonth.filter((x) => x.status === 'SENT').map((x) => `${x.channel === 'ZALO' ? 'Zalo' : 'SMS'} – ${PURPOSE_VI[x.purpose] || x.purpose}: ${x.n}`).join(' · ')) : null,
      el('form', { class: 'toolbar', 'data-action': 'msg-filter' },
        el('label', {}, 'Kênh', el('select', { name: 'channel' }, [['', 'Tất cả'], ['ZALO', 'Zalo'], ['SMS', 'SMS']].map(([k, l]) => el('option', { value: k, selected: k === (root.dataset.msgChannel || '') }, l)))),
        el('label', {}, 'Kết quả', el('select', { name: 'status' }, [['', 'Tất cả'], ['SENT', 'Đã gửi'], ['FAILED', 'Lỗi']].map(([k, l]) => el('option', { value: k, selected: k === (root.dataset.msgStatus || '') }, l)))),
        el('label', {}, 'Số điện thoại', el('input', { name: 'phone', value: root.dataset.msgPhone || '', inputmode: 'tel', maxlength: '15', placeholder: 'Một phần số' })),
        el('button', { class: 'btn btn--sm', type: 'submit' }, 'Lọc')),
      admin.table(['Lúc', 'Kênh', 'Mục đích', 'Số điện thoại', 'Kết quả'], data.items.map((m) => el('tr', {},
        el('td', { class: 'small nowrap' }, admin.dt(m.created_at)), el('td', {}, m.channel === 'ZALO' ? 'Zalo' : 'SMS'),
        el('td', { class: 'small' }, PURPOSE_VI[m.purpose] || m.purpose, m.template_id ? el('div', { class: 'tiny muted' }, `Mẫu ${m.template_id}`) : null),
        el('td', { class: 'small' }, m.phone || el('span', { class: 'muted' }, '(đã ẩn)')),
        el('td', {}, m.status === 'SENT' ? el('span', { class: 'badge badge--go' }, 'Đã gửi') : el('span', { class: 'badge badge--stop', title: m.error || '' }, 'Lỗi'),
          m.error ? el('div', { class: 'tiny muted' }, short(m.error)) : null))), 'Chưa có tin nào'),
      el('p', { class: 'tiny muted' }, 'Hiện 200 tin gần nhất. Số điện thoại được ẩn sau thời gian lưu dữ liệu cá nhân (Cấu hình › DATA_RETENTION_DAYS).'));
  }

  admin.register({
    id: 'archive', title: 'Sao lưu & lịch sử', perm: 'LEADER_REPORT',
    async render(root) {
      const [bk, rev, msg] = await Promise.all([backupPanel(), revisionsPanel(root), messagesPanel(root)]);
      root.replaceChildren(bk, rev, msg);
    },
  });

  actionDelegate.register({
    'rev-filter'(f) { const root = $('#tab'); root.dataset.revTable = f.table.value; root.dataset.revKey = f.key.value.trim(); admin.reload(); },
    'msg-filter'(f) { const root = $('#tab'); root.dataset.msgChannel = f.channel.value; root.dataset.msgStatus = f.status.value; root.dataset.msgPhone = f.phone.value.replace(/\D/g, ''); admin.reload(); },
    async 'rev-restore'(b) {
      if (!(await confirmDialog(`Khôi phục "${b.dataset.label}" về bản này? Dữ liệu hiện tại sẽ được lưu lại trước khi ghi đè.`, { okText: 'Khôi phục' }))) return;
      b.disabled = true;
      try {
        const r = await apiClient.post(`/api/admin/archive/revisions/${b.dataset.id}/restore`, {});
        toast(r.mode === 'INSERT' ? 'Đã thêm lại dữ liệu đã xóa' : 'Đã khôi phục bản cũ', 'ok');
        admin.reload();
      } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    },
    async 'bk-download'(b) {
      b.disabled = true;
      try { await admin.download(`/api/admin/archive/backup/download?media=${b.dataset.media}`, 'hht-sao-luu.json.gz'); toast('Đã tải bản sao lưu', 'ok'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    async 'bk-telegram'(b) {
      b.disabled = true;
      try { await apiClient.post('/api/admin/archive/backup/telegram', {}); toast('Đã gửi bản sao lưu vào nhóm Telegram', 'ok'); admin.reload(); } catch (e) { toast(e.message, 'error'); b.disabled = false; }
    },
  });
})();
