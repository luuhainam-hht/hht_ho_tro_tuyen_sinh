/** Trang Lộ trình học tập: chọn trình độ + ngành -> cây lộ trình (js/roadmapTree.js). */
(function () {
  'use strict';
  const form = $('form[data-action="roadmap-filter"]');
  const p = hht.params();
  let majorsLoaded = false;

  async function load() {
    const education = form.education.value;
    const major = form.major.value;
    const q = new URLSearchParams(Object.entries({ education, major }).filter(([, v]) => v));
    history.replaceState(null, '', `${location.pathname}?${q}`);
    const data = await apiClient.get(`/api/handbook/roadmap${major ? `?major=${encodeURIComponent(major)}` : ''}`);
    if (!majorsLoaded) {
      const groups = new Map();
      for (const m of data.majors) { if (!groups.has(m.faculty)) groups.set(m.faculty, []); groups.get(m.faculty).push(m); }
      form.major.append(...[...groups].map(([f, list]) => el('optgroup', { label: `Khoa ${f}` }, list.map((m) => el('option', { value: m.code, selected: m.code === major }, m.name)))));
      majorsLoaded = true;
    }
    const host = $('#roadmap');
    hhtRoadmap.render(host, data, education);
    host.append(el('div', { class: 'btn-row mt-s no-print' }, el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'roadmap-png',
      'data-sub': `${hhtRoadmap.EDU[education]}${data.major ? ` · Ngành ${data.major.name}` : ''}` }, '⬇ Lưu sơ đồ thành ảnh (gửi Zalo cho bố mẹ)')));
    if (data.major) {
      host.append(el('div', { class: 'btn-row mt-m' },
        el('a', { class: 'btn btn--sm', href: `/nganh-chi-tiet.html?code=${encodeURIComponent(data.major.code)}` }, `Xem chi tiết ngành ${data.major.name}`),
        el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'ask', 'data-question': `Lộ trình học ngành ${data.major.name} từ ${hhtRoadmap.EDU[education].toLowerCase()} như thế nào, có liên thông lên Cao đẳng, Đại học được không?`, 'data-major': data.major.code }, 'Hỏi trợ lý về lộ trình này')));
    } else {
      host.append(el('p', { class: 'small muted mt-m' }, 'Chọn một ngành để xem thời gian, nội dung học từng giai đoạn và cơ hội việc làm cụ thể.'));
    }
  }

  if (p.get('education') && form.education.querySelector(`option[value="${p.get('education')}"]`)) form.education.value = p.get('education');
  if (p.get('major')) form.major.append(el('option', { value: p.get('major'), selected: true }, 'Đang tải…'));
  form.addEventListener('change', () => load().catch((e) => toast(e.message, 'error')));
  actionDelegate.register({
    'roadmap-filter': () => load().catch((e) => toast(e.message, 'error')),
    async 'roadmap-png'(b) { try { await hhtRoadmap.toPng($('#roadmap'), { subtitle: b.dataset.sub }); toast('Đã lưu ảnh sơ đồ', 'ok'); } catch (e) { toast(e.message, 'error'); } },
  });
  load().then(() => {
    // bỏ option tạm khi đã có danh sách thật
    const tmp = [...form.major.options].filter((o) => o.textContent === 'Đang tải…');
    tmp.forEach((o) => o.remove());
    if (p.get('major')) form.major.value = p.get('major');
  }).catch((e) => $('#roadmap').replaceChildren(el('p', { class: 'note note--stop' }, e.message)));
})();
