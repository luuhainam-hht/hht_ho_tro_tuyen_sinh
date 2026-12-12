/**
 * Tab "Báo cáo lãnh đạo" (LEADER_REPORT – Lãnh đạo, Phòng Tuyển sinh, Quản trị): chỉ số chính so với kỳ trước,
 * phễu tuyển sinh, hồ sơ theo khoa/ngành so với chỉ tiêu, hiệu suất cán bộ tư vấn, xu hướng theo ngày, tin được đọc nhiều.
 * In ra / lưu PDF bằng nút "In báo cáo" (giao diện in ẩn thanh điều hướng).
 */
(function () {
  'use strict';
  const KPI = [
    ['sessions', 'Lượt trò chuyện với trợ lý'], ['questions', 'Câu hỏi của thí sinh'], ['surveys', 'Lượt khảo sát gợi ý ngành'],
    ['consults', 'Yêu cầu tư vấn với cán bộ'], ['registered', 'Đăng ký xét tuyển'], ['booked', 'Lịch hẹn mới'], ['attended', 'Đã đến nộp hồ sơ'], ['noShow', 'Vắng hẹn'],
  ];
  const SOURCE = { direct: 'Vào thẳng / không rõ', facebook: 'Facebook', google: 'Google', zalo: 'Zalo', tiktok: 'TikTok', youtube: 'YouTube', 'hht.edu.vn': 'Website Trường' };
  const fmt = (n) => (n ?? 0).toLocaleString('vi-VN');
  const d = (iso) => iso.split('-').reverse().join('/');

  function delta(k) {
    if (k.change === null) return el('span', { class: 'kpi-delta up' }, 'mới phát sinh');
    if (!k.change) return el('span', { class: 'kpi-delta' }, `= kỳ trước (${fmt(k.previous)})`);
    return el('span', { class: `kpi-delta ${k.change > 0 ? 'up' : 'down'}` }, `${k.change > 0 ? '▲' : '▼'} ${Math.abs(k.change)}% so với kỳ trước (${fmt(k.previous)})`);
  }
  const fillCell = (fill) => {
    if (fill === null || fill === undefined) return el('span', { class: 'muted' }, '–');
    const bar = el('span', { class: fill >= 100 ? 'is-full' : fill >= 80 ? 'is-warn' : '' }); bar.style.width = `${Math.min(100, fill)}%`;
    return el('div', { class: 'load-bar' }, el('span', { class: 'load-track' }, bar), el('strong', {}, `${fill}%`));
  };

  admin.register({
    id: 'leader', title: 'Báo cáo lãnh đạo', perm: 'LEADER_REPORT', events: ['APPOINTMENT_BOOKED', 'HANDOFF_CREATED'],
    async render(root) {
      const q = new URLSearchParams(Object.entries({ from: root.dataset.lFrom || '', to: root.dataset.lTo || '' }).filter(([, v]) => v));
      const r = await apiClient.get(`/api/admin/reports/leader?${q}`);
      const maxF = Math.max(1, ...r.funnel.map((f) => f.n));
      const maxDay = Math.max(1, ...r.daily.map((x) => x.booked + x.consults + x.surveys));
      const conv = (a, b) => (a ? `${Math.round((b / a) * 1000) / 10}%` : '–');
      root.replaceChildren(
        el('form', { class: 'toolbar', 'data-action': 'leader-range' },
          el('label', {}, 'Từ ngày', el('input', { type: 'date', name: 'from', value: r.range.from })),
          el('label', {}, 'Đến ngày', el('input', { type: 'date', name: 'to', value: r.range.to })),
          el('button', { class: 'btn btn--sm', type: 'submit' }, 'Xem'),
          [['7', '7 ngày'], ['30', '30 ngày'], ['90', 'Quý']].map(([n, label]) => el('button', { class: 'btn btn--sm btn--ghost', type: 'button', 'data-action': 'leader-quick', 'data-days': n }, label)),
          el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'print' }, 'In báo cáo / lưu PDF'),
          el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'leader-weekly' }, 'Báo cáo tuần (Telegram)')),
        el('div', { id: 'leader-weekly' }),
        el('p', { class: 'small muted' }, `Kỳ báo cáo ${d(r.range.from)} – ${d(r.range.to)} (${r.range.days} ngày), so với kỳ trước ${d(r.previous.from)} – ${d(r.previous.to)}.`),
        el('div', { class: 'kpis' }, KPI.map(([k, label]) => el('div', { class: 'kpi' }, el('span', {}, label), el('strong', {}, fmt(r.kpis[k].value)), delta(r.kpis[k])))),
        r.handoff.overdue || r.handoff.unassigned ? el('p', { class: 'note mt-m' }, el('strong', {}, 'Cần chỉ đạo: '),
          [r.handoff.overdue ? `${r.handoff.overdue} yêu cầu tư vấn chờ quá 24 giờ` : null, r.handoff.unassigned ? `${r.handoff.unassigned} yêu cầu chưa có cán bộ phụ trách` : null].filter(Boolean).join('; '), ` (tổng đang mở: ${r.handoff.backlog}).`) : null,
        el('div', { class: 'grid-2 mt-m' },
          el('section', { class: 'panel' }, el('h3', {}, 'Phễu tuyển sinh trong kỳ'),
            el('div', { class: 'funnel' }, r.funnel.map((f, i) => {
              const bar = el('div', { class: 'funnel-bar' }); bar.style.width = `${(f.n / maxF) * 100}%`;
              return el('div', { class: 'funnel-row' }, el('span', {}, f.label), el('div', { class: 'funnel-track' }, bar),
                el('strong', {}, fmt(f.n), i ? el('div', { class: 'tiny muted' }, conv(r.funnel[i - 1].n, f.n)) : null));
            })),
            el('p', { class: 'tiny muted mt-s' }, 'Tỉ lệ dưới mỗi số = so với bước liền trên. Các bước đếm độc lập (một thí sinh có thể bỏ qua bước giữa).')),
          el('section', { class: 'panel' }, el('h3', {}, 'Hoạt động theo ngày'),
            r.daily.length ? el('div', { class: 'spark', role: 'img', 'aria-label': 'Lịch hẹn, tư vấn, khảo sát theo ngày' }, r.daily.map((x) => {
              const n = x.booked + x.consults + x.surveys;
              const b = el('span', { title: `${d(x.day)}: ${x.booked} lịch hẹn · ${x.consults} tư vấn · ${x.surveys} khảo sát` }); b.style.height = `${(n / maxDay) * 100}%`; return b;
            })) : null,
            el('p', { class: 'tiny muted' }, 'Mỗi cột = lịch hẹn + yêu cầu tư vấn + khảo sát trong ngày (rê chuột để xem chi tiết).'),
            r.consultChannels.length ? el('p', { class: 'small' }, 'Nguồn yêu cầu tư vấn: ', r.consultChannels.map((c) => `${{ CHAT: 'từ trợ lý', CONTACT: 'trang Liên hệ', RECOMMEND: 'khảo sát' }[c.channel] || c.channel} ${c.n}`).join(' · ')) : null)),
        el('section', { class: 'panel mt-m' }, el('h3', {}, 'Thí sinh đến từ đâu (nguồn truy cập)'),
          (() => {
            const src = r.sources || []; const max = Math.max(1, ...src.map((x) => x.total));
            return src.length ? admin.table(['Nguồn', 'Đăng ký xét tuyển', 'Đặt lịch', 'Hỏi cán bộ', 'Sự kiện', 'Tổng', ''], src.map((x) => {
              const bar = el('span', {}); bar.style.width = `${(x.total / max) * 100}%`;
              return el('tr', {}, el('td', {}, el('strong', {}, x.label || SOURCE[x.source] || x.source)), el('td', {}, fmt(x.registrations)), el('td', {}, fmt(x.appointments)),
                el('td', {}, fmt(x.consults)), el('td', {}, fmt(x.events || 0)), el('td', {}, el('strong', {}, fmt(x.total))), el('td', { class: 'w-40' }, el('div', { class: 'load-bar' }, el('span', { class: 'load-track' }, bar))));
            })) : el('p', { class: 'small muted' }, 'Chưa có dữ liệu nguồn trong kỳ.');
          })(),
          el('p', { class: 'tiny muted mt-s' }, 'Nguồn lấy từ đường dẫn thí sinh bấm vào lần đầu (Facebook, Zalo, Google…), giữ 30 ngày. Muốn đếm chính xác từng tờ rơi, băng rôn, bài đăng: tạo mã QR ở tab "Mã QR theo kênh".')),
        el('section', { class: 'panel mt-m' }, el('h3', {}, 'Hồ sơ theo khoa so với chỉ tiêu (cả năm tuyển sinh)'),
          admin.table(['Khoa', 'Số ngành', 'Chỉ tiêu', 'Đã đặt lịch', 'Đã nộp', 'Đạt chỉ tiêu'], r.faculties.map((f) => el('tr', {},
            el('td', {}, el('strong', {}, f.faculty)), el('td', {}, String(f.majors)), el('td', {}, fmt(f.quota)), el('td', {}, fmt(f.booked)), el('td', {}, fmt(f.attended)), el('td', {}, fillCell(f.fill)))))),
        el('div', { class: 'grid-2 mt-m' },
          el('section', { class: 'panel' }, el('h3', {}, 'Ngành nhiều hồ sơ nhất'),
            admin.table(['Ngành', 'Trong kỳ', 'Tổng', 'Đạt chỉ tiêu'], r.majors.filter((m) => m.booked_total).slice(0, 12).map((m) => el('tr', {},
              el('td', {}, m.name, el('div', { class: 'tiny muted' }, m.faculty)), el('td', {}, String(m.booked_period)), el('td', {}, String(m.booked_total)), el('td', {}, fillCell(m.fill)))), 'Chưa có lịch hẹn')),
          el('section', { class: 'panel' }, el('h3', {}, 'Ngành chưa có hồ sơ (cần đẩy mạnh truyền thông)'),
            el('ul', { class: 'small' }, r.majors.filter((m) => !m.booked_total).slice(0, 15).map((m) => el('li', {}, `${m.name} – Khoa ${m.faculty}${m.quota ? ` (chỉ tiêu ${m.quota})` : ''}`))))),
        el('div', { class: 'grid-2 mt-m' },
          el('section', { class: 'panel' }, el('h3', {}, 'Cán bộ tư vấn'),
            admin.table(['Cán bộ', 'Nhận trong kỳ', 'Đã trả lời', 'TB giờ phản hồi', 'Đang mở'], r.advisors.map((a) => el('tr', {},
              el('td', {}, a.name), el('td', {}, String(a.received)), el('td', {}, String(a.answered)), el('td', {}, a.avgHours !== null ? String(a.avgHours) : '–'),
              el('td', {}, `${a.open}/${a.capacity}`, a.open > a.capacity ? el('span', { class: 'badge badge--stop ml-s' }, 'Quá tải') : null))), 'Chưa có cán bộ nhận tư vấn')),
          el('section', { class: 'panel' }, el('h3', {}, 'Tin tức được đọc nhiều'),
            r.topNews.length ? el('ol', { class: 'small' }, r.topNews.map((n) => el('li', {}, el('a', { href: `/tin-tuc-chi-tiet.html?slug=${encodeURIComponent(n.slug)}`, target: '_blank', rel: 'noopener' }, n.title), ` – ${fmt(n.views)} lượt xem`)))
              : el('p', { class: 'small muted' }, 'Chưa có tin đã đăng.'))));
    },
  });

  actionDelegate.register({
    async 'leader-weekly'() {
      const box = $('#leader-weekly');
      try {
        const w = await apiClient.get('/api/admin/reports/weekly');
        box.replaceChildren(el('section', { class: 'panel mt-m' }, el('h3', {}, 'Báo cáo tuần (tự gửi sáng thứ Hai)'),
          el('pre', { class: 'chunk' }, w.text),
          w.channels.length ? el('button', { class: 'btn btn--sm btn--primary', 'data-action': 'leader-weekly-send' }, 'Gửi ngay qua Telegram')
            : el('p', { class: 'small muted' }, 'Chưa cấu hình kênh Telegram (ALERT_TELEGRAM_BOT_TOKEN, ALERT_TELEGRAM_CHAT_ID) nên chưa gửi tự động được.'),
          el('p', { class: 'tiny muted' }, 'Bật/tắt ở Cấu hình › Báo cáo tuần qua Telegram.')));
      } catch (e) { toast(e.message, 'error'); }
    },
    async 'leader-weekly-send'(b) {
      b.disabled = true;
      try { await apiClient.post('/api/admin/reports/weekly/send', {}); toast('Đã gửi báo cáo tuần', 'ok'); } catch (e) { toast(e.message, 'error'); } finally { b.disabled = false; }
    },
    'leader-range'(f) { const root = $('#tab'); root.dataset.lFrom = f.from.value; root.dataset.lTo = f.to.value; admin.reload(); },
    'leader-quick'(b) {
      const root = $('#tab');
      const to = new Date(); const from = new Date(Date.now() - (Number(b.dataset.days) - 1) * 86400000);
      const iso = (x) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(x);
      root.dataset.lFrom = iso(from); root.dataset.lTo = iso(to); admin.reload();
    },
  });
})();
