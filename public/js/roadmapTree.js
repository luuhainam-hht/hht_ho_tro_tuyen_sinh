/**
 * Sơ đồ cây lộ trình học tập – vẽ TỪ DƯỚI LÊN: gốc là trình độ hiện tại của thí sinh (lớp 9 ≈ 15 tuổi / lớp 12 ≈ 18 tuổi /
 * đã có bằng), nhánh là các hệ được học (theo "trình độ đầu vào"), lên tiếp theo "hệ học tiếp", rồi liên thông Đại học và
 * ngọn là việc làm. Mỗi nút hệ ghi các MỐC theo tuổi (vd Hệ 9+: 17 tuổi nhận bằng Trung cấp, 18 tuổi bằng THPT, 19 tuổi
 * bằng Cao đẳng) – mốc Phòng Tuyển sinh khai ở Quản trị › Lộ trình học tập, hệ chưa khai thì suy từ thời gian học.
 * Đường nối vẽ bằng SVG theo vị trí thật của các nút, tự vẽ lại khi đổi cỡ màn hình.
 * Dùng ở trang Lộ trình học tập, tab "Lộ trình" của trang chi tiết ngành và phần Xem trước trong quản trị.
 */
(function () {
  'use strict';
  const EDU = { THCS: 'Tốt nghiệp lớp 9 (THCS)', THPT: 'Tốt nghiệp lớp 12 (THPT)', HIGHER: 'Đã có bằng Trung cấp / Cao đẳng / Đại học' };
  const START_AGE = { THCS: 15, THPT: 18, HIGHER: null };
  const UNI_YEARS = 1.5; // liên thông Đại học sau Cao đẳng (khi hệ chưa khai mốc Đại học)
  const ns = 'http://www.w3.org/2000/svg';
  const isCollege = (l) => (l.universityPath !== undefined ? l.universityPath : (l.code === 'CAO_DANG' || l.code === 'HE_9_PLUS' || /cao đẳng/i.test(l.name)));
  const isUni = (text) => /đại học/i.test(text || '');
  const clip = (s, n = 140) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
  const fmt = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

  /** "Khoảng 2 năm", "4 năm (3 + 1)", "18 tháng" -> số năm; không đọc được -> null. */
  function yearsOf(text) {
    const s = String(text || '').toLowerCase();
    const y = /(\d+(?:[.,]\d+)?)\s*(?:–|-|đến)?\s*(?:\d+(?:[.,]\d+)?\s*)?năm/.exec(s);
    if (y) return Number(y[1].replace(',', '.'));
    const m = /(\d+)\s*(?:–|-)?\s*(?:\d+\s*)?tháng/.exec(s);
    return m ? Number(m[1]) / 12 : null;
  }
  /** Mốc của một hệ: [{ years, text }] – cấu hình, không có thì "Nhận bằng <hệ>" sau thời gian học. */
  function stepsOf(l, prog) {
    if (l.roadmapSteps?.length) return l.roadmapSteps.map((s) => ({ years: Number(s.years), text: s.text }));
    const y = yearsOf(prog?.duration || l.roadmapDuration || l.typicalDuration || '');
    return [{ years: y, text: `${/sơ cấp/i.test(l.shortName) ? 'Nhận chứng chỉ' : 'Nhận bằng'} ${l.shortName}` }];
  }

  /** Dựng tầng: trả { rows: [[node]], edges: [[fromId, toId, dashed]] } – rows[0] là tầng dưới cùng. */
  function build(data, education) {
    const prog = Object.fromEntries((data.major?.programs || []).map((p) => [p.level, p]));
    const inMajor = (code) => !data.major || data.major.levels.includes(code);
    const levels = data.levels.filter((l) => inMajor(l.code));
    const byCode = Object.fromEntries(levels.map((l) => [l.code, l]));
    const entry = levels.filter((l) => (l.educationLevels || []).includes(education));
    const start = START_AGE[education] ?? null;
    const depth = new Map(entry.map((l) => [l.code, 1]));
    const begin = new Map(entry.map((l) => [l.code, 0])); // số năm kể từ điểm xuất phát lúc bắt đầu học hệ này (sớm nhất)
    const steps = new Map(levels.map((l) => [l.code, stepsOf(l, prog[l.code])]));
    const span = (code) => Math.max(0, ...steps.get(code).filter((s) => !isUni(s.text)).map((s) => s.years || 0));
    const edges = [];
    const queue = entry.map((l) => l.code);
    const edgeKeys = new Set();
    while (queue.length) {
      const code = queue.shift();
      for (const next of byCode[code]?.nextLevels || []) {
        if (!byCode[next] || next === code) continue;
        if (!edgeKeys.has(`${code}>${next}`)) { edgeKeys.add(`${code}>${next}`); edges.push([code, next, false]); }
        const d = depth.get(code) + 1;
        const b = begin.get(code) + span(code);
        if (!begin.has(next) || begin.get(next) > b) begin.set(next, b);
        if (!depth.has(next) || depth.get(next) < d) { if (d <= 6) { depth.set(next, d); queue.push(next); } }
      }
    }
    // "Tuổi 17" khi biết tuổi xuất phát; đã có bằng thì "Sau 2 năm".
    const when = (years) => (years === null || years === undefined || Number.isNaN(years) ? null
      : start !== null ? `Tuổi ${fmt(start + years)}` : `Sau ${fmt(years)} năm`);
    const node = (l) => {
      const p = prog[l.code] || {};
      const b = begin.get(l.code) || 0;
      const own = steps.get(l.code).filter((s) => !isUni(s.text));
      return {
        id: l.code, kind: 'level', title: l.shortName, abbr: l.abbr,
        duration: p.duration || l.roadmapDuration || l.typicalDuration || '',
        startAt: depth.get(l.code) > 1 ? when(b) : null,
        milestones: own.map((s) => ({ at: s.years ? when(b + s.years) : null, text: s.text })),
        text: clip(p.studyContent || l.roadmapNote || '', 120),
      };
    };
    const maxD = Math.max(1, ...depth.values());
    const rows = [[{ id: 'ROOT', kind: 'root', title: EDU[education] || education, startAt: start !== null ? `Khoảng ${start} tuổi` : null,
      text: data.major ? `Quan tâm ngành ${data.major.name}` : 'Điểm xuất phát của em' }]];
    for (let d = 1; d <= maxD; d += 1) rows.push(levels.filter((l) => depth.get(l.code) === d).map(node));
    for (const l of entry) edges.push(['ROOT', l.code, false]);
    // Liên thông Đại học sau các hệ có bằng Cao đẳng: tuổi sớm nhất = mốc "Đại học" đã khai, hoặc hết hệ + 1,5 năm.
    const colleges = levels.filter((l) => depth.has(l.code) && isCollege(l));
    const top = [];
    if (colleges.length) {
      const uniAt = Math.min(...colleges.map((l) => {
        const u = steps.get(l.code).find((s) => isUni(s.text) && s.years);
        return (begin.get(l.code) || 0) + (u ? u.years : span(l.code) + UNI_YEARS);
      }));
      top.push({ id: 'UNI', kind: 'uni', title: hht.content('roadmap.university.title', 'Liên thông Đại học'),
        startAt: Number.isFinite(uniAt) && uniAt > 0 ? `Nhận bằng Đại học từ ${start !== null ? `khoảng ${fmt(start + uniAt)} tuổi` : `sau khoảng ${fmt(uniAt)} năm`}` : null,
        text: hht.content('roadmap.university.text', 'Tốt nghiệp Cao đẳng có thể học liên thông lên Đại học tại các trường liên kết.') });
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
    return { rows: rows.filter((r) => r.length), edges, empty: !entry.length, start };
  }

  function nodeEl(n) {
    return el('div', { class: `rm-node rm-node--${n.kind}`, 'data-node': n.id },
      n.kind === 'level' && n.abbr ? el('span', { class: 'rm-abbr' }, n.abbr) : null,
      el('strong', { class: 'rm-title' }, n.title),
      n.startAt ? el('span', { class: 'rm-age' }, n.kind === 'level' ? `Vào học: ${n.startAt.toLowerCase()}` : n.startAt) : null,
      n.duration ? el('span', { class: 'rm-dur' }, `⏱ ${n.duration}`) : null,
      n.milestones?.length ? el('ol', { class: 'rm-miles' }, n.milestones.map((m) => el('li', {}, m.at ? el('b', {}, m.at) : null, el('span', {}, m.text)))) : null,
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
      p.dataset.from = from; p.dataset.to = to;
      svg.append(p);
    }
  }

  /**
   * Bố cục (Phòng Tuyển sinh chỉnh ở Quản trị): { rowGap, colGap, nodeWidth, offsets: { THCS: { HE_9_PLUS: { x, y } } } }.
   * Vị trí kéo thả chỉ áp dụng khi sơ đồ đủ rộng (≥ 640px); trên điện thoại ô tự xếp để không tràn màn hình.
   */
  function applyLayout(wrap, tree, layout, education) {
    if (layout.rowGap) tree.style.setProperty('--rm-row-gap', `${layout.rowGap}px`);
    if (layout.colGap) tree.style.setProperty('--rm-col-gap', `${layout.colGap}px`);
    if (layout.nodeWidth) tree.style.setProperty('--rm-node-w', `${layout.nodeWidth}px`);
    const offsets = layout.offsets?.[education] || {};
    const wide = wrap.clientWidth >= 640;
    tree.querySelectorAll('[data-node]').forEach((n) => {
      const o = offsets[n.dataset.node];
      n.style.transform = wide && o ? `translate(${o.x}px, ${o.y}px)` : '';
    });
  }

  /** Kéo thả ô trong quản trị: cập nhật offsets[education] rồi báo onChange. Nhấp đúp một ô = trả về chỗ cũ. */
  function enableDrag(wrap, tree, layout, education, redraw, onChange) {
    layout.offsets = layout.offsets || {};
    const offs = () => (layout.offsets[education] = layout.offsets[education] || {});
    tree.classList.add('rm-tree--edit');
    tree.querySelectorAll('[data-node]').forEach((n) => {
      n.setAttribute('title', 'Kéo để di chuyển ô · nhấp đúp để trả về chỗ cũ');
      n.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || wrap.clientWidth < 640) return;
        e.preventDefault();
        const id = n.dataset.node;
        const start = { ...(offs()[id] || { x: 0, y: 0 }) };
        const sx = e.clientX; const sy = e.clientY;
        n.setPointerCapture(e.pointerId);
        n.classList.add('is-dragging');
        const move = (ev) => {
          const x = Math.round((start.x + ev.clientX - sx) / 4) * 4;
          const y = Math.round((start.y + ev.clientY - sy) / 4) * 4;
          offs()[id] = { x: Math.max(-900, Math.min(900, x)), y: Math.max(-900, Math.min(900, y)) };
          n.style.transform = `translate(${offs()[id].x}px, ${offs()[id].y}px)`;
          redraw();
        };
        const up = () => {
          n.removeEventListener('pointermove', move); n.removeEventListener('pointerup', up); n.removeEventListener('pointercancel', up);
          n.classList.remove('is-dragging');
          const o = offs()[id];
          if (o && !o.x && !o.y) delete offs()[id];
          onChange?.(layout);
        };
        n.addEventListener('pointermove', move); n.addEventListener('pointerup', up); n.addEventListener('pointercancel', up);
      });
      n.addEventListener('dblclick', () => { delete offs()[n.dataset.node]; n.style.transform = ''; redraw(); onChange?.(layout); });
    });
  }

  /**
   * Vẽ vào host. data = kết quả /api/handbook/roadmap.
   * opts.layout: bố cục đang chỉnh (mặc định data.layout); opts.editable + opts.onChange: cho kéo thả trong quản trị.
   */
  function render(host, data, education, opts = {}) {
    const layout = opts.layout || data.layout || {};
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
    const text = el('ol', { class: 'visually-hidden' }, t.rows.map((row) => el('li', {}, row.map((n) => `${n.title}${n.duration ? ` (${n.duration})` : ''}${(n.milestones || []).map((m) => `; ${m.at ? `${m.at}: ` : ''}${m.text}`).join('')}`).join(' hoặc '))));
    host.replaceChildren(el('p', { class: 'small muted rm-hint' }, `↑ Đọc từ dưới lên: điểm xuất phát${t.start !== null ? ` (khoảng ${t.start} tuổi)` : ''} → hệ đào tạo (mốc nhận bằng theo tuổi) → học tiếp → liên thông → việc làm. Tốt nghiệp hệ nào cũng có thể đi làm ngay.`), wrap, text);
    const redraw = () => draw(wrap, t.edges);
    const relayout = () => { applyLayout(wrap, tree, layout, education); redraw(); };
    requestAnimationFrame(relayout);
    if (opts.editable) enableDrag(wrap, tree, layout, education, redraw, opts.onChange);
    // Rê chuột / chạm vào một ô: tô đậm các nhánh nối với ô đó (học từ đâu lên, học tiếp đi đâu).
    const focus = (id) => {
      wrap.classList.toggle('rm-focus', Boolean(id));
      wrap.querySelectorAll('.rm-edge').forEach((e) => e.classList.toggle('is-on', Boolean(id) && (e.dataset.from === id || e.dataset.to === id)));
      wrap.querySelectorAll('[data-node]').forEach((n) => n.classList.toggle('is-on', n.dataset.node === id || [...wrap.querySelectorAll('.rm-edge.is-on')].some((e) => e.dataset.from === n.dataset.node || e.dataset.to === n.dataset.node)));
    };
    tree.querySelectorAll('[data-node]').forEach((n) => {
      n.addEventListener('pointerenter', () => focus(n.dataset.node));
      n.addEventListener('pointerleave', () => focus(null));
    });
    // Vẽ lại khi đổi cỡ (kể cả khi tab đang ẩn rồi mới hiện: lúc ẩn rộng 0 nên chưa vẽ được đường nối).
    if (window.ResizeObserver) { const ro = new ResizeObserver(relayout); ro.observe(wrap); }
    else window.addEventListener('resize', relayout);
    document.fonts?.ready?.then(relayout);
  }


  /**
   * Lưu sơ đồ thành ảnh PNG (gửi phụ huynh qua Zalo): vẽ lại lên canvas từ vị trí thật trên màn hình –
   * đường nối lấy từ SVG, ô lấy màu nền/viền theo CSS, chữ ngắt dòng theo độ rộng từng phần tử.
   */
  async function toPng(host, { title = 'Lộ trình học tập – Trường Cao đẳng Công nghệ cao Hà Nội', subtitle = '' } = {}) {
    const wrap = host.querySelector('.rm-wrap');
    if (!wrap) throw new Error('Chưa có sơ đồ để lưu');
    await document.fonts?.ready;
    const box = wrap.getBoundingClientRect();
    const pad = 24; const head = subtitle ? 78 : 56; const foot = 34; const scale = 2;
    const W = Math.ceil(box.width + pad * 2); const H = Math.ceil(box.height + head + foot + pad);
    const cv = document.createElement('canvas');
    cv.width = W * scale; cv.height = H * scale;
    const g = cv.getContext('2d');
    g.scale(scale, scale);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    const bodyFont = getComputedStyle(document.body).fontFamily;
    g.fillStyle = '#c8102e'; g.font = `700 20px ${bodyFont}`; g.textBaseline = 'top'; g.fillText(title, pad, 18);
    if (subtitle) { g.fillStyle = '#52606d'; g.font = `400 14px ${bodyFont}`; g.fillText(subtitle, pad, 46); }
    const ox = pad - box.left; const oy = head - box.top;
    // Đường nối
    wrap.querySelectorAll('svg.rm-lines path').forEach((p) => {
      const cs = getComputedStyle(p);
      g.save(); g.translate(pad, head);
      g.strokeStyle = cs.stroke && cs.stroke !== 'none' ? cs.stroke : '#c8102e';
      g.lineWidth = parseFloat(cs.strokeWidth) || 2;
      const dash = (cs.strokeDasharray || 'none') === 'none' ? [] : cs.strokeDasharray.split(/[ ,]+/).map(parseFloat).filter((x) => x > 0);
      g.setLineDash(dash); g.globalAlpha = parseFloat(cs.opacity || '1');
      g.stroke(new Path2D(p.getAttribute('d')));
      g.restore();
    });
    const rr = (x, y, w, h, r0) => { const r = Math.max(0, Math.min(r0, w / 2, h / 2)); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const wrapText = (text, maxW) => {
      const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
      const lines = []; let cur = '';
      for (const w of words) { const t = cur ? `${cur} ${w}` : w; if (g.measureText(t).width <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; } }
      if (cur) lines.push(cur);
      return lines;
    };
    wrap.querySelectorAll('.rm-node').forEach((n) => {
      const r = n.getBoundingClientRect(); const cs = getComputedStyle(n);
      const x = r.left + ox; const y = r.top + oy;
      g.fillStyle = cs.backgroundColor || '#fff'; rr(x, y, r.width, r.height, parseFloat(cs.borderTopLeftRadius) || 10); g.fill();
      g.strokeStyle = cs.borderTopColor || '#f0b3bd'; g.lineWidth = parseFloat(cs.borderTopWidth) || 2; g.setLineDash([]); g.stroke();
      // Phần tử lá (chỉ chứa chữ): vẽ chữ trong khung của chính nó.
      const leaves = [...n.querySelectorAll('*')].filter((e) => e.childElementCount === 0 && e.textContent.trim() && e.getClientRects().length);
      for (const e of leaves) {
        const es = getComputedStyle(e); const er = e.getBoundingClientRect();
        // Nhãn có nền riêng (vd. ô tuổi "Vào học: tuổi 17"): tô nền trước, không thì chữ trắng/nhạt bị mất.
        const bg = es.backgroundColor;
        if (bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg)) {
          g.fillStyle = bg; rr(er.left + ox, er.top + oy, er.width, er.height, parseFloat(es.borderTopLeftRadius) || 4); g.fill();
        }
        g.font = `${es.fontStyle} ${es.fontWeight} ${es.fontSize} ${es.fontFamily}`;
        g.fillStyle = es.color; g.textBaseline = 'top';
        const lh = parseFloat(es.lineHeight) || parseFloat(es.fontSize) * 1.35;
        const maxW = Math.max(er.width, 20);
        const lines = wrapText(e.textContent, maxW + 1);
        const align = es.textAlign === 'center' || getComputedStyle(n).textAlign === 'center' ? 'center' : 'left';
        g.textAlign = align;
        if (e.tagName === 'LI' || e.parentElement?.tagName === 'LI') g.textAlign = 'left';
        lines.forEach((ln, i) => g.fillText(ln, (g.textAlign === 'center' ? er.left + er.width / 2 : er.left) + ox, er.top + oy + i * lh + Math.max(0, (lh - parseFloat(es.fontSize)) / 2)));
        g.textAlign = 'left';
      }
    });
    g.fillStyle = '#7b8794'; g.font = `400 12px ${bodyFont}`; g.textBaseline = 'bottom';
    g.fillText(`Đọc từ dưới lên · ${location.host || 'tuyển sinh HHT'} · Thông tin tham khảo, căn cứ cuối cùng là thông báo của Nhà trường`, pad, H - 12);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
    const a = el('a', { href: URL.createObjectURL(blob), download: 'lo-trinh-hoc-tap.png' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  window.hhtRoadmap = { render, build, EDU, yearsOf, toPng };
})();
