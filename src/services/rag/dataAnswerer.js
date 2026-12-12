'use strict';
/**
 * Trả lời thẳng từ dữ liệu tuyển sinh trong CSDL cho các câu hỏi "có chủ thể + khía cạnh" rõ ràng – không cần AI,
 * chính xác hơn so khớp Hỏi đáp (vd. "Trưởng khoa CNTT là ai?" từng khớp nhầm Hỏi đáp "Khoa CNTT tuyển ngành gì").
 *   - Khoa X: trưởng/phó khoa, giảng viên, ở đâu, số điện thoại/email, thành lập, giới thiệu;
 *   - Ngành X: học bao lâu, ra trường làm gì, học những gì;
 *   - Ngày hội tư vấn / tham quan Trường sắp diễn ra;
 *   - "Trường có đào tạo/dạy X không?" (tìm theo tên ngành);
 *   - "Ngành nào thu nhập cao?" (khi ngành có nhập thu nhập khởi điểm).
 * Không nhận ra hoặc dữ liệu trống -> null, để các bước sau (Hỏi đáp, tài liệu, AI) xử lý như cũ. Không bao giờ đoán.
 */
const { normalizeVi } = require('../../utils/textNormalize');
const { LEVEL_LIST } = require('../../constants/catalog');

const LIVE_TITLE = 'Dữ liệu tuyển sinh cập nhật trên hệ thống';
const CACHE_MS = 60_000;
const levelName = (c) => LEVEL_LIST.find((l) => l.code === c)?.shortName || c;
const has = (q, re) => re.test(q);
// Từ chung trong tên ngành: không đủ để nhận ra một ngành ("công nghệ", "kỹ thuật"…).
const GENERIC = new Set(['cong', 'nghe', 'ky', 'thuat', 'quan', 'tri', 'va', 'nganh', 'nghe', 'thiet', 'ke', 'dich', 'vu', 'cham', 'soc', 'hoc', 'chuong', 'trinh', 'theo']);
const money = (n) => `${Number(n).toLocaleString('vi-VN')} đồng`;

function createDataAnswerer({ db, configService, logger = console }) {
  let cache = { at: 0, majors: [], faculties: [], programs: new Map(), levelDur: new Map() };

  async function load() {
    if (Date.now() - cache.at < CACHE_MS) return cache;
    const year = configService.getOr('CURRENT_ADMISSION_YEAR', null);
    const [{ rows: majors }, { rows: faculties }, { rows: programs }, { rows: lv }] = await Promise.all([
      db.query(`SELECT code, name, faculty, levels, duration, career_paths, curriculum, skills, description, salary_min, salary_max, job_placement, placement_note
                  FROM majors WHERE is_active${year ? ' AND admission_year = ?' : ''} ORDER BY name`, year ? [year] : []),
      db.query('SELECT * FROM faculty_profiles').catch(() => ({ rows: [] })),
      db.query('SELECT major_code, level, duration FROM major_programs').catch(() => ({ rows: [] })),
      db.query("SELECT code, roadmap_duration FROM admission_levels WHERE roadmap_duration <> ''").catch(() => ({ rows: [] })),
    ]);
    const byMajor = new Map();
    for (const p of programs) { if (!byMajor.has(p.major_code)) byMajor.set(p.major_code, []); byMajor.get(p.major_code).push(p); }
    const facNames = [...new Set([...majors.map((m) => m.faculty), ...faculties.map((f) => f.name)])];
    cache = {
      at: Date.now(),
      majors: majors.map((m) => ({ ...m, phrases: phrasesOf(m.name) })),
      faculties: facNames.map((n) => ({ name: n, norm: normalizeVi(n), profile: faculties.find((f) => f.name === n) || null })),
      programs: byMajor,
      levelDur: new Map(lv.map((x) => [x.code, x.roadmap_duration])),
    };
    return cache;
  }

  /** Cụm từ nhận ra ngành: tên đầy đủ, từng phần (tách dấu phẩy/ngoặc/"và"), bỏ tiền tố "Công nghệ/Kỹ thuật". */
  function phrasesOf(name) {
    const full = normalizeVi(name);
    const parts = String(name).split(/[,()]|\s+và\s+/i).map((x) => normalizeVi(x)).filter(Boolean);
    const out = new Set([full, ...parts]);
    for (const p of [...out]) {
      out.add(p.replace(/^(cong nghe|ky thuat|nganh)\s+/, ''));
      const w = p.split(' ');
      if (w.length >= 3) out.add(w.slice(0, 2).join(' ')); // "tiếng hàn" -> Tiếng Hàn Quốc
    }
    return [...out].filter((p) => p.length >= 3 && p.split(' ').some((w) => !GENERIC.has(w) && w.length >= 2));
  }
  const contains = (q, p) => (` ${q} `).includes(` ${p} `);

  /** Ngành được nhắc tới: cụm dài nhất khớp; nhiều ngành cùng cụm -> ưu tiên tên trùng hẳn. */
  function findMajor(q, majors) {
    let best = null;
    for (const m of majors) {
      for (const p of m.phrases) {
        if (!contains(q, p)) continue;
        // Cụm một từ ("hàn", "da") dễ trùng nghĩa khác ("Hàn Quốc") -> chỉ nhận khi đi sau "ngành/nghề".
        if (!p.includes(' ') && !/\b(nganh|nghe|hoc)\s*$/.test(` ${q} `.split(` ${p} `)[0])) continue;
        const score = p.length + (p === normalizeVi(m.name) ? 0.5 : 0);
        if (!best || score > best.score) best = { m, score };
      }
    }
    return best?.m || null;
  }
  function findFaculty(q, faculties) {
    if (!/\bkhoa\b/.test(q)) return null;
    let best = null;
    for (const f of faculties) {
      const acro = f.norm.split(/[\s-]+/).filter(Boolean).map((w) => w[0]).join('');
      const variants = [f.norm, f.norm.replace(/^(cong nghe|ky thuat)\s+/, ''), ...f.norm.split(/\s+-\s+/), acro.length >= 3 ? acro : ''].filter((x) => x.length >= 3);
      for (const v of variants) if (contains(q, v) && (!best || v.length > best.len)) best = { f, len: v.length };
    }
    return best?.f || null;
  }

  const cite = (url) => [{ n: 1, title: LIVE_TITLE, url, chunkId: null, heading: null, sourceCode: null, pages: null }];
  const reply = (answer, url, extra = {}) => ({ answer, citations: cite(url), ...extra });

  function facultyAnswer(q, f) {
    const p = f.profile;
    if (!p) return null;
    const leaders = (p.people || []).filter((x) => x.group === 'LEADER');
    const teachers = (p.people || []).filter((x) => x.group !== 'LEADER');
    const url = `/khoa.html?ten=${encodeURIComponent(f.name)}`;
    const who = (x) => `${x.title ? `${x.title}: ` : ''}${x.name}`;
    if (has(q, /\b(truong khoa|pho khoa|pho truong khoa|chu nhiem khoa|ban chu nhiem|lanh dao khoa|ai (phu trach|quan ly|dung dau))\b/)) {
      if (!leaders.length) return null;
      const want = has(q, /\bpho\b/) ? leaders.filter((x) => /phó/i.test(x.title || '')) : has(q, /\btruong khoa\b/) ? leaders.filter((x) => /trưởng khoa/i.test(x.title || '') && !/phó/i.test(x.title || '')) : leaders;
      const list = want.length ? want : leaders;
      return reply(`Ban chủ nhiệm Khoa ${f.name}:\n${list.map((x) => `- ${who(x)}`).join('\n')}${list.length < leaders.length ? `\n(Ban chủ nhiệm khoa gồm: ${leaders.map(who).join('; ')}.)` : ''}`, url);
    }
    if (has(q, /\b(giang vien|thay co|giao vien|doi ngu)\b/)) {
      if (!leaders.length && !teachers.length) return null;
      return reply(`Đội ngũ Khoa ${f.name}:\n${[...leaders, ...teachers].map((x) => `- ${who(x)}`).join('\n')}\nXem ảnh và giới thiệu ở trang khoa.`, url);
    }
    if (has(q, /\b(o dau|dia chi|dia diem|van phong|phong khoa|tang may|nha nao|cho nao)\b/)) {
      if (!p.location) return null;
      return reply(`Văn phòng Khoa ${f.name}: ${p.location}.${p.phone ? ` Điện thoại: ${p.phone}.` : ''}`, url);
    }
    if (has(q, /\b(so dien thoai|sdt|dien thoai|hotline|email|mail|lien he|lien lac)\b/)) {
      if (!p.phone && !p.email) return null;
      return reply(`Liên hệ Khoa ${f.name}:${p.phone ? `\n- Điện thoại: ${p.phone}` : ''}${p.email ? `\n- Email: ${p.email}` : ''}${p.location ? `\n- Địa điểm: ${p.location}` : ''}`, url);
    }
    if (has(q, /\b(thanh lap|ra doi|nam nao|bao nhieu nam)\b/) && p.founded) return reply(`Khoa ${f.name} thành lập ${/^\d/.test(p.founded) ? 'ngày ' : ''}${p.founded}.`, url);
    if (has(q, /\b(gioi thieu|the nao|co tot khong|ve khoa|chuc nang|dinh huong)\b/) && (p.intro || (p.orientations || []).length)) {
      return reply([`Khoa ${f.name}${p.founded ? ` (thành lập ${p.founded})` : ''}.`, p.intro, leaders.length ? `Ban chủ nhiệm: ${leaders.map(who).join('; ')}.` : null,
        (p.orientations || []).length ? `Định hướng: ${p.orientations.slice(0, 4).join('; ')}.` : null].filter(Boolean).join('\n'), url);
    }
    return null;
  }

  function majorAnswer(q, m, programs, levelDur = new Map()) {
    const url = `/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`;
    const extra = { majorCodes: [m.code] };
    if (has(q, /\b(hoc (bao lau|may nam|bao nhieu nam|trong bao lau|het bao lau)|thoi gian (hoc|dao tao)|may nam thi ra truong|bao lau thi ra truong)\b/)) {
      const ps = (programs.get(m.code) || []).filter((p) => p.duration && m.levels.includes(p.level));
      if (ps.length) return reply(`Thời gian học ngành ${m.name}:\n${ps.map((p) => `- ${levelName(p.level)}: ${p.duration}`).join('\n')}`, url, { ...extra, intent: 'NGANH' });
      if (m.duration) return reply(`Thời gian học ngành ${m.name}: ${m.duration}.`, url, { ...extra, intent: 'NGANH' });
      // Ngành chưa nhập thời gian riêng: dùng thời gian chung của hệ (tab Lộ trình học tập) nếu có.
      const byLevel = m.levels.filter((l) => levelDur.get(l));
      if (byLevel.length) return reply(`Ngành ${m.name} tuyển ${byLevel.map(levelName).join(', ')}. Thời gian học theo hệ:\n${byLevel.map((l) => `- ${levelName(l)}: ${levelDur.get(l)}`).join('\n')}`, url, { ...extra, intent: 'NGANH' });
      return null;
    }
    if (has(q, /\b(ra truong (lam|lam nghe|lam viec) (gi|o dau)|lam (nghe|viec|cong viec) gi|co hoi viec lam|viec lam|lam o dau|ra lam gi|dau ra|tuong lai)\b/)) {
      if (!(m.career_paths || []).length && !m.salary_max && !m.job_placement) return null;
      return reply([`Sau khi tốt nghiệp ngành ${m.name}, em có thể làm:`, ...(m.career_paths || []).map((x) => `- ${x}`),
        m.salary_max ? `Thu nhập khởi điểm tham khảo: ${m.salary_min ? `${money(m.salary_min)} – ` : 'đến '}${money(m.salary_max)}/tháng.` : null,
        m.job_placement ? `Doanh nghiệp tuyển dụng ngay sau tốt nghiệp${m.placement_note ? ` (${m.placement_note})` : ''}.` : null].filter(Boolean).join('\n'), url, { ...extra, intent: 'VIEC_LAM' });
    }
    if (has(q, /\b(hoc (nhung )?(gi|mon gi|cai gi)|chuong trinh (hoc|dao tao)|noi dung hoc|mon hoc|hoc nhung mon)\b/)) {
      const cur = m.curriculum || []; const sk = m.skills || [];
      if (!cur.length && !sk.length && !m.description) return null;
      return reply([`Ngành ${m.name}:`, m.description || null, cur.length ? `Chương trình học: ${cur.join('; ')}.` : null, sk.length ? `Kỹ năng đạt được: ${sk.join('; ')}.` : null].filter(Boolean).join('\n'), url, { ...extra, intent: 'NGANH' });
    }
    return null;
  }

  async function eventsAnswer() {
    const { rows } = await db.query(
      `SELECT title, location, starts_at, capacity, status,
              COALESCE((SELECT SUM(r.guests) FROM event_registrations r WHERE r.event_id = e.id AND r.status <> 'CANCELLED'), 0)::int AS taken
         FROM admission_events e WHERE status IN ('PUBLISHED', 'CLOSED') AND starts_at > now() ORDER BY starts_at LIMIT 5`,
    ).catch(() => ({ rows: [] }));
    if (!rows.length) return null;
    const vn = (d, o) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', ...o }).format(new Date(d));
    return reply(`Có. Sự kiện tuyển sinh sắp tới:\n${rows.map((e) => `- ${e.title}: ${vn(e.starts_at, { hour: '2-digit', minute: '2-digit', hour12: false })} ngày ${vn(e.starts_at, { weekday: 'long', day: '2-digit', month: '2-digit' })}`
      + `${e.location ? `, ${e.location}` : ''}${e.status === 'CLOSED' ? ' (đã đóng đăng ký)' : e.capacity ? ` (còn ${Math.max(0, e.capacity - e.taken)} chỗ)` : ''}`).join('\n')}\nĐăng ký miễn phí tại trang Sự kiện tuyển sinh, Nhà trường sẽ nhắn tin nhắc lịch hôm trước.`,
    '/su-kien.html', { intent: 'LICH' });
  }

  /**
   * question: câu hỏi gốc. Trả { answer, citations, intent?, majorCodes? } hoặc null.
   */
  async function tryAnswer(question, { majorCode = null, facultyOnly = false } = {}) {
    const q = normalizeVi(question);
    if (!q || q.length < 4) return null;
    if (facultyOnly && /\b(rieng|ca nhan|nha rieng|nha o|diem|ho so|ngay sinh|mat khau)\b/.test(q)) return null;
    try {
      const d = await load();
      const fac = findFaculty(q, d.faculties);
      if (fac) {
        const a = facultyAnswer(q, fac);
        if (a) return { intent: 'GIOI_THIEU', majorCodes: [], ...a };
      }
      if (facultyOnly) return null;
      if (has(q, /\b(ngay hoi|su kien|tham quan truong|open day|hoi thao tu van|ngay hoi tu van)\b/)) {
        const a = await eventsAnswer();
        if (a) return a;
      }
      // "Trường có đào tạo/dạy/có ngành X không?"
      const ask = /\b(co (dao tao|day|nganh|hoc|tuyen)|dao tao|day)\s+(.+?)\s+(khong|ko|k)\b/.exec(q);
      if (ask && !fac) {
        const obj = ask[3].replace(/^(nganh|nghe|mon|tieng)\s+/, (m) => (m.startsWith('tieng') ? m : '')).trim();
        const hits = obj.length >= 3 ? d.majors.filter((m) => contains(normalizeVi(m.name), obj) || m.phrases.some((p) => contains(p, obj))) : [];
        if (hits.length) {
          return reply(`Có. Trường đang tuyển sinh:\n${hits.slice(0, 6).map((m) => `- ${m.name} (Khoa ${m.faculty}): ${m.levels.map(levelName).join(', ')}`).join('\n')}`,
            hits.length === 1 ? `/nganh-chi-tiet.html?code=${encodeURIComponent(hits[0].code)}` : '/nganh.html', { intent: 'NGANH', majorCodes: hits.slice(0, 3).map((m) => m.code) });
        }
      }
      if (has(q, /\bnganh nao\b.*\b(luong|thu nhap)\b.*\b(cao|tot|nhat)\b/)) {
        const top = d.majors.filter((m) => m.salary_max).sort((a, b) => b.salary_max - a.salary_max).slice(0, 5);
        if (!top.length) {
          const jobs = d.majors.filter((m) => m.job_placement).slice(0, 6);
          return reply(`Các khoa chưa công bố thu nhập khởi điểm cho từng ngành nên chưa thể xếp hạng ngành lương cao.${jobs.length ? `\nCác ngành có doanh nghiệp tuyển dụng ngay sau tốt nghiệp:\n${jobs.map((m) => `- ${m.name}`).join('\n')}` : ''}\nEm có thể xem tab "Việc làm" ở trang từng ngành, hoặc gọi hotline để được tư vấn theo sở thích của em.`, '/nganh.html', { intent: 'VIEC_LAM', majorCodes: jobs.slice(0, 3).map((m) => m.code) });
        }
        if (top.length >= 1) {
          return reply(`Theo thu nhập khởi điểm tham khảo các khoa cung cấp:\n${top.map((m) => `- ${m.name}: ${m.salary_min ? `${money(m.salary_min)} – ` : 'đến '}${money(m.salary_max)}/tháng`).join('\n')}\nThu nhập thực tế tùy năng lực và doanh nghiệp.`, '/nganh.html', { intent: 'VIEC_LAM', majorCodes: top.map((m) => m.code) });
        }
      }
      // Không nêu tên ngành nhưng đang xem trang một ngành ("học bao lâu?") -> dùng ngành đó.
      const major = findMajor(q, d.majors) || (majorCode && !fac ? d.majors.find((m) => m.code === majorCode) : null);
      if (major) return majorAnswer(q, major, d.programs, d.levelDur);
      return null;
    } catch (err) {
      logger.warn?.('[data-answer] lỗi, bỏ qua:', err.message);
      return null;
    }
  }

  return { tryAnswer, invalidate: () => { cache.at = 0; } };
}

module.exports = { createDataAnswerer };
