(function () {
  'use strict';
  const { LEVEL_SHORT, fmtDate } = hht;

  // Tra cứu lịch hẹn ngay trên trang chủ -> chuyển sang trang chi tiết /hen.html
  const openAppointment = (code) => { location.href = `/hen.html?code=${encodeURIComponent(code)}`; };

  actionDelegate.register({
    'home-lookup'(form) {
      const code = hhtQr.extractCode(form.code.value);
      if (code) openAppointment(code);
      else { toast('Mã hẹn có dạng HS-XXXX-XXXX (8 ký tự sau chữ HS). Vui lòng kiểm tra lại.', 'error'); form.code.focus(); }
    },
    async 'home-scan'() {
      const code = await hhtQr.scan();
      if (code) openAppointment(code);
    },
    'hero-ask'(form) {
      const q = form.q.value.trim();
      if (q) openChat({ question: q });
      form.reset();
    },
  });

  function renderBoard(overview) {
    const list = $('#board-list');
    const items = [...overview.ongoingSchedule, ...overview.upcomingSchedule].slice(0, 5);
    if (!items.length) {
      list.replaceChildren(el('li', {}, 'Hiện không có đợt nào đang mở. Theo dõi thông báo tuyển sinh năm tới hoặc gọi hotline.'));
      $('#board-title').textContent = 'Lịch tuyển sinh';
      $('#board-title').removeAttribute('data-cms');
      return;
    }
    list.replaceChildren(...items.map((s) => el('li', {},
      el('span', {}, el('span', { class: `badge ${s.status === 'ONGOING' ? 'badge--go' : 'badge--wait'}` }, s.status === 'ONGOING' ? 'Đang diễn ra' : 'Sắp tới')),
      el('strong', {}, `${s.title}`),
      el('span', { class: 'small muted' }, `${s.audience} · ${s.detail}`))));
  }

  let popularLoaded = false; // đã có câu hỏi nhiều từ máy chủ thì không ghi đè bằng câu nhập tay
  /** Nút câu hỏi nhanh + thẻ lối tắt lấy theo Nội dung trang web (Phòng Tuyển sinh sửa). */
  function renderEditable() {
    const chips = hht.contentLines('home.hero.chips');
    if (chips.length && !popularLoaded) $('#hero-chips').replaceChildren(...chips.map((q) => el('button', { class: 'chip', type: 'button', 'data-action': 'ask' }, q)));
    const cards = hht.contentLines('home.paths').map((l) => l.split('|').map((x) => x.trim())).filter((x) => x[0]);
    if (cards.length) {
      $('#home-paths').replaceChildren(...cards.map(([title, desc, href]) => el('a', { class: 'path', href: href || '#' }, el('strong', {}, title), desc ? el('span', {}, desc) : null)));
      $('#home-paths').style.setProperty('--paths', String(Math.min(cards.length, 4)));
    }
  }
  renderEditable();
  document.addEventListener('hht:content', () => { renderEditable(); loadPopular(); });

  /** Câu hỏi nhanh = câu thí sinh hỏi nhiều nhất (tự cập nhật); lỗi mạng thì giữ câu nhập tay. */
  async function loadPopular() {
    try {
      const { items } = await apiClient.get('/api/handbook/popular-questions');
      if (!items?.length) return;
      popularLoaded = true;
      $('#hero-chips').replaceChildren(...items.map((q) => el('button', {
        class: `chip${q.source === 'PINNED' ? '' : ' chip--hot'}`, type: 'button', 'data-action': 'ask',
        title: q.sessions ? `${q.sessions} lượt hỏi gần đây` : null,
      }, q.question)));
      $('#hero-chips').setAttribute('aria-label', 'Câu hỏi được hỏi nhiều');
    } catch { /* giữ câu nhập tay */ }
  }
  loadPopular();

  /** Tin tuyển sinh mới nhất (3 tin) – ẩn cả khối khi chưa có tin nào. */
  async function loadNews() {
    try {
      const { items } = await apiClient.get('/api/news?size=3');
      if (!items.length) return;
      $('#home-news').replaceChildren(...items.map(hhtNews.card));
      $('#home-news-section').classList.remove('hidden');
    } catch { /* bỏ qua: trang chủ vẫn dùng được khi chưa có bảng tin */ }
  }

  async function load() {
    try {
      const [ov, guide, majors] = await Promise.all([
        apiClient.get('/api/handbook/overview'), apiClient.get('/api/handbook/guide'), apiClient.get('/api/handbook/majors'),
      ]);
      renderBoard(ov);
      const facts = hht.contentLines('home.hero.facts', 'Trường công lập trực thuộc UBND TP Hà Nội\nXét tuyển, không thi đầu vào');
      $('#hero-facts').replaceChildren(
        facts[0] ? el('span', {}, facts[0]) : null,
        el('span', {}, el('strong', {}, String(ov.majorCount)), ' ngành, nghề trong cẩm nang'),
        el('span', {}, el('strong', {}, String(ov.faculties.length)), ' khoa đào tạo'),
        ...facts.slice(1).map((f) => el('span', {}, f)));
      $('#steps').replaceChildren(...guide.steps.map((s) => el('li', {}, el('h3', {}, s.title), el('p', {}, s.detail))));
      const siteCfg = (await hht.meta().catch(() => ({}))).config || {};
      const groups = new Map();
      for (const m of majors.majors) {
        if (!groups.has(m.faculty)) groups.set(m.faculty, []);
        groups.get(m.faculty).push(m);
      }
      $('#faculties').replaceChildren(...[...groups].map(([fac, list]) => el('div', { class: 'faculty' },
        el('h3', {}, el('span', {}, hht.facultyLink(fac, siteCfg)), el('small', {}, `${list.length} ngành`)),
        el('ul', {}, list.map((m) => el('li', {}, el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}` },
          m.name, ' ', el('span', { class: 'small muted' }, m.levels.map((l) => LEVEL_SHORT[l]).join(', ')))))))));
    } catch (err) {
      toast(err.message, 'error');
    }
    void fmtDate;
  }
  load();
  loadNews();
})();
