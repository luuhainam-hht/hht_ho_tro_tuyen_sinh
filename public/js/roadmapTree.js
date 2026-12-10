/**
 * Sơ đồ cây lộ trình học tập – vẽ TỪ DƯỚI LÊN: gốc là trình độ hiện tại của thí sinh (lớp 9 / lớp 12 / đã có bằng),
 * nhánh là các hệ được học (theo "trình độ đầu vào" của từng hệ), lên tiếp theo "hệ học tiếp" (Phòng Tuyển sinh cấu hình
 * ở danh mục hệ), rồi liên thông Đại học và ngọn là việc làm. Đường nối vẽ bằng SVG theo vị trí thật của các nút,
 * tự vẽ lại khi đổi cỡ màn hình. Dùng ở trang Lộ trình học tập và tab "Lộ trình" của trang chi tiết ngành.
 */
(function () {
  'use strict';
  const EDU = { THCS: 'Tốt nghiệp lớp 9 (THCS)', THPT: 'Tốt nghiệp lớp 12 (THPT)', HIGHER: 'Đã có bằng Trung cấp / Cao đẳng / Đại học' };
  const ns = 'http://www.w3.org/2000/svg';
  // Hệ nối lên "Liên thông Đại học": Phòng Tuyển sinh tích ở Quản trị › Lộ trình học tập (dữ liệu cũ: đoán theo tên hệ).
  const isCollege = (l) => (l.universityPath !== undefined ? l.universityPath : (l.code === 'CAO_DANG' || l.code === 'HE_9_PLUS' || /cao đẳng/i.test(l.name)));
  const clip = (s, n = 140) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');

  /** Dựng tầng: trả { rows: [[node]], edges: [[fromId, toId, dashed]] } – rows[0] là tầng dưới cùng. */
  function build(data, education) {
    const prog = Object.fromEntries((data.major?.programs || []).map((p) => [p.level, p]));
    const inMajor = (code) => !data.major || data.major.levels.includes(code);
    const levels = data.levels.filter((l) => inMajor(l.code));
    const byCode = Object.fromEntries(levels.map((l) => [l.code, l]));
    const entry = levels.filter((l) => (l.educationLevels || []).includes(education));
    const depth = new Map(entry.map((l) => [l.code, 1]));
    const edges = [];
    const queue = entry.map((l) => l.code);
    const edgeKeys = new Set();
    while (queue.length) {
      const code = queue.shift();
      for (const next of byCode[code]?.nextLevels || []) {
        if (!byCode[next] || next === code) continue;
        if (!edgeKeys.has(`${code}>${next}`)) { edgeKeys.add(`${code}>${next}`); edges.push([code, next, false]); }
        const d = depth.get(code) + 1;
        if (!depth.has(next) || depth.get(next) < d) { if (d <= 6) { depth.set(next, d); queue.push(next); } }
      }
    }
    const node = (l) => {
      const p = prog[l.code] || {};
      return {
        id: l.code, kind: 'level', title: l.shortName === l.abbr ? l.shortName : `${l.shortName}`, abbr: l.abbr,
        duration: p.duration || l.roadmapDuration || l.typicalDuration || '', text: clip(p.studyContent || l.roadmapNote || l.description || l.name),
      };
    };
    const maxD = Math.max(1, ...depth.values());
    const rows = [[{ id: 'ROOT', kind: 'root', title: EDU[education] || education, text: data.major ? `Quan tâm ngành ${data.major.name}` : 'Điểm xuất phát của em' }]];
    for (let d = 1; d <= maxD; d += 1) rows.push(levels.filter((l) => depth.get(l.code) === d).map(node));
    for (const l of entry) edges.push(['ROOT', l.code, false]);
    // Liên thông Đại học sau các hệ có bằng Cao đẳng
    const colleges = levels.filter((l) => depth.has(l.code) && isCollege(l));
    const top = [];
    if (colleges.length) {
      top.push({ id: 'UNI', kind: 'uni', title: hht.content('roadmap.university.title', 'Liên thông Đại học'), text: hht.content('roadmap.university.text', 'Tốt nghiệp Cao đẳng có thể học liên thông lên Đại học tại các trường liên kết.') });
      for (const c of colleges) edges.push([c.code, 'UNI', false]);
    }
    if (top.length) rows.push(top);
    const careers = data.major?.careerPaths || [];
    const salary = data.major?.salaryMax ? `Thu nhập khởi điểm tham khảo ${data.major.salaryMin ? `${(data.major.salaryMin / 1e6).toLocaleString('vi-VN')}–` : 'đến '}${(data.major.salaryMax / 1e6).toLocaleString('vi-VN')} triệu/tháng.` : '';
    rows.push([{
      id: 'JOB', kind: 'job', title: hht.content('roadmap.career.title', 'Đi làm / Khởi nghiệp'),
      list: careers.slice(0, 6), text: [data.major?.jobPlacement ? `Doanh nghiệp tuyển dụng ngay${data.major.placementNote ? `: ${data.major.placementNote}` : ''}.` : '', salary].filter(Boolean).join(' ')
        || (careers.length ? '' : hht.content('roadmap.career.text', 'Được giới thiệu việc làm tại doanh nghiệp đối tác sau tốt nghiệp.')),
    }]);
    // Ngọn "Đi làm": nối từ các hệ cuối nhánh (không còn hệ học tiếp) và từ Liên thông Đại học.
    const hasNext = new Set(edges.filter(([a, b]) => byCode[a] && byCode[b]).map(([a]) => a));
    for (const l of levels.filter((x) => depth.has(x.code) && !hasNext.has(x.code))) edges.push([l.code, 'JOB', false]);
    if (top.length) edges.push(['UNI', 'JOB', false]);
    return { rows: rows.filter((r) => r.length), edges, empty: !entry.length };
  }

  function nodeEl(n) {
    return el('div', { class: `rm-node rm-node--${n.kind}`, 'data-node': n.id },
      n.kind === 'level' && n.abbr ? el('span', { class: 'rm-abbr' }, n.abbr) : null,
      el('strong', { class: 'rm-title' }, n.title),
      n.duration ? el('span', { class: 'rm-dur' }, `⏱ ${n.duration}`) : null,
      n.text ? el('span', { class: 'rm-text' }, n.text) : null,
      n.list?.length ? el('ul', { class: 'rm-list' }, n.list.map((x) => el('li', {}, x))) : null);
  }

  function draw(host, edges) {
    const svg = host.querySelector('svg.rm-lines');
    const box = host.getBoundingClientRect();
    svg.setAttribute('width', String(box.width)); svg.setAttribute('height', String(box.height));
    svg.replaceChildren();
    const pos = (id) => { const n = host.querySelector(`[data-node="${id}"]`); if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left - box.left + r.width / 2, top: r.top - box.top, bottom: r.bottom - box.top }; };
    for (const [from, to, dashed] of edges) {
      const a = pos(from); const b = pos(to);
      if (!a || !b) continue;
      // nút dưới (from) nối lên nút trên (to): từ mép trên của from tới mép dưới của to
      const y1 = a.top; const y2 = b.bottom; const mid = (y1 + y2) / 2;
      const p = document.createElementNS(ns, 'path');
      p.setAttribute('d', `M${a.x},${y1} C${a.x},${mid} ${b.x},${mid} ${b.x},${y2}`);
      p.setAttribute('class', dashed ? 'rm-edge rm-edge--job' : 'rm-edge');
      svg.append(p);
    }
  }

  /** Vẽ vào host. data = kết quả /api/handbook/roadmap. */
  function render(host, data, education) {
    const t = build(data, education);
    if (t.empty) {
      host.replaceChildren(el('p', { class: 'note' }, data.major ? `Ngành ${data.major.name} chưa tuyển hệ phù hợp với trình độ "${EDU[education]}". Em chọn trình độ khác hoặc xem ngành khác nhé.` : 'Chưa có hệ đào tạo phù hợp với trình độ này.'));
      return;
    }
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'rm-lines'); svg.setAttribute('aria-hidden', 'true');
    const tree = el('div', { class: 'rm-tree', role: 'img', 'aria-label': 'Sơ đồ lộ trình học tập từ dưới lên' },
      t.rows.map((row, i) => el('div', { class: 'rm-row', 'data-row': String(i) }, row.map(nodeEl))));
    const wrap = el('div', { class: 'rm-wrap' }, svg, tree);
    // Bản chữ cho trình đọc màn hình
    const text = el('ol', { class: 'visually-hidden' }, t.rows.map((row) => el('li', {}, row.map((n) => `${n.title}${n.duration ? ` (${n.duration})` : ''}`).join(' hoặc '))));
    host.replaceChildren(el('p', { class: 'small muted rm-hint' }, '↑ Đọc từ dưới lên: điểm xuất phát → hệ đào tạo → học tiếp → liên thông → việc làm. Tốt nghiệp hệ nào cũng có thể đi làm ngay.'), wrap, text);
    const redraw = () => draw(wrap, t.edges);
    requestAnimationFrame(redraw);
    if (window.ResizeObserver) { const ro = new ResizeObserver(redraw); ro.observe(wrap); }
    else window.addEventListener('resize', redraw);
    document.fonts?.ready?.then(redraw);
  }

  window.hhtRoadmap = { render, build, EDU };
})();
