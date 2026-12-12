'use strict';
/**
 * Hồ sơ khoa đào tạo (bảng faculty_profiles, khóa = tên khoa đúng như cột majors.faculty):
 * thông tin chung, ban chủ nhiệm + giảng viên (có ảnh), vị trí chức năng, định hướng phát triển, thành tích, ảnh bìa, thư viện ảnh.
 * Danh sách khoa luôn lấy từ các ngành đang tuyển; khoa chưa có hồ sơ vẫn hiện (rỗng) để Phòng Tuyển sinh điền.
 * "Điền nhanh bằng AI": dán đoạn giới thiệu khoa trên website trường -> AI tách thành các trường để cán bộ duyệt rồi lưu.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');

const MAX_PEOPLE = 40;
const MAX_GALLERY = 24;
const GROUPS = Object.freeze({ LEADER: 'Ban chủ nhiệm khoa', TEACHER: 'Giảng viên' });
const mediaUrl = (id) => (id ? `/api/media/${id}` : null);
const clean = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const lines = (arr, n = 30, len = 400) => (Array.isArray(arr) ? arr : String(arr || '').split('\n')).map((x) => clean(x, len)).filter(Boolean).slice(0, n);

/** Mức đầy đủ (%) để Phòng Tuyển sinh biết khoa nào còn thiếu. */
function completeness(p) {
  if (!p) return 0;
  const checks = [p.founded, p.location, p.phone, p.email, p.intro, (p.orientations || []).length, (p.people || []).some((x) => x.group === 'LEADER'),
    (p.people || []).some((x) => x.mediaId || x.photoPath), p.cover_media_id, (p.gallery || []).length];
  return Math.round((checks.filter(Boolean).length / checks.length) * 100);
}

function view(p, name) {
  const x = p || { name };
  return {
    name: x.name, founded: x.founded || '', location: x.location || '', phone: x.phone || '', email: x.email || '', websiteUrl: x.website_url || '',
    intro: x.intro || '', orientations: x.orientations || [], achievements: x.achievements || [],
    people: (x.people || []).map((q) => ({ ...q, photoUrl: q.mediaId ? mediaUrl(q.mediaId) : q.photoPath || null })),
    coverMediaId: x.cover_media_id || null, coverUrl: mediaUrl(x.cover_media_id),
    gallery: (x.gallery || []).filter((g) => g && g.id).map((g) => ({ id: Number(g.id), url: mediaUrl(g.id), caption: g.caption || '' })),
    updatedAt: x.updated_at || null, completeness: completeness(p),
  };
}
const hasContent = (v) => Boolean(v.intro || v.founded || v.phone || v.people.length || v.orientations.length || v.gallery.length || v.coverUrl);

function createFacultyService({ db, llm = null, mediaService = null, broadcast = () => {} }) {
  async function facultyNames() {
    const { rows } = await db.query(`SELECT faculty, COUNT(*)::int AS n FROM majors WHERE is_active GROUP BY faculty ORDER BY faculty`);
    return rows;
  }

  /** Công khai: một khoa + các ngành của khoa (để trang khoa và tab "Về khoa"). null nếu khoa chưa có nội dung. */
  async function publicProfile(name) {
    const { rows } = await db.query('SELECT * FROM faculty_profiles WHERE name = ?', [name]);
    const v = view(rows[0], name);
    const { rows: majors } = await db.query(
      `SELECT code, name, levels, cover_media_id FROM majors WHERE is_active AND faculty = ? ORDER BY name`, [name],
    );
    if (!majors.length && !rows[0]) throw new HttpError(404, 'Không tìm thấy khoa');
    return { ...v, hasContent: hasContent(v), majors: majors.map((m) => ({ code: m.code, name: m.name, levels: m.levels, coverUrl: mediaUrl(m.cover_media_id) })) };
  }

  /** Công khai: danh sách khoa có nội dung (cho liên kết "Khoa …"). */
  async function publicList() {
    const { rows } = await db.query('SELECT * FROM faculty_profiles');
    return rows.map((r) => view(r, r.name)).filter(hasContent).map((v) => ({ name: v.name, coverUrl: v.coverUrl }));
  }

  /** Quản trị: mọi khoa (từ ngành + hồ sơ đã có), kèm mức đầy đủ; scope = khoa của Cán bộ Khoa. */
  async function adminList(scope = null) {
    const [names, { rows }] = await Promise.all([facultyNames(), db.query('SELECT * FROM faculty_profiles')]);
    const byName = new Map(rows.map((r) => [r.name, r]));
    const all = [...new Set([...names.map((n) => n.faculty), ...rows.map((r) => r.name)])].filter((n) => !scope || n === scope);
    return all.map((n) => ({ ...view(byName.get(n), n), majorCount: names.find((x) => x.faculty === n)?.n || 0 }))
      .sort((a, b) => b.majorCount - a.majorCount || a.name.localeCompare(b.name, 'vi'));
  }

  function normalize(body) {
    const people = (Array.isArray(body.people) ? body.people : []).slice(0, MAX_PEOPLE).map((q) => ({
      group: GROUPS[q.group] ? q.group : 'LEADER',
      title: clean(q.title, 80), name: clean(q.name, 100), note: clean(q.note, 200) || undefined,
      mediaId: q.mediaId ? Number(q.mediaId) : undefined,
      // Ảnh tĩnh có sẵn trong web (vd. ảnh nhóm thực hiện) – chỉ nhận đường dẫn nội bộ /img/…
      photoPath: !q.mediaId && /^\/img\/[\w/.-]+\.(jpe?g|png|webp)$/i.test(String(q.photoPath || '')) ? q.photoPath : undefined,
    })).filter((q) => q.name);
    const gallery = (Array.isArray(body.gallery) ? body.gallery : []).slice(0, MAX_GALLERY).filter((g) => g && g.id).map((g) => ({ id: Number(g.id), caption: clean(g.caption, 200) }));
    const email = clean(body.email, 120);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Email khoa chưa đúng định dạng');
    const web = clean(body.websiteUrl, 300);
    if (web && !/^https?:\/\//i.test(web)) throw new HttpError(400, 'Trang khoa phải là đường dẫn bắt đầu bằng http:// hoặc https://');
    return {
      founded: clean(body.founded, 60), location: clean(body.location, 300), phone: clean(body.phone, 40), email, website_url: web,
      intro: String(body.intro ?? '').trim().slice(0, 4000), orientations: lines(body.orientations), achievements: lines(body.achievements),
      people, cover_media_id: body.coverMediaId ? Number(body.coverMediaId) : null, gallery,
    };
  }

  async function save(name, body, { actor, ip, scope = null }) {
    if (scope && name !== scope) throw new HttpError(403, `Bạn chỉ được sửa thông tin Khoa ${scope}`);
    const names = await facultyNames();
    const { rows: had } = await db.query('SELECT 1 FROM faculty_profiles WHERE name = ?', [name]);
    if (!had[0] && !names.some((n) => n.faculty === name)) throw new HttpError(404, 'Không có ngành nào thuộc khoa này');
    const f = normalize(body);
    const ids = [f.cover_media_id, ...f.gallery.map((g) => g.id), ...f.people.map((q) => q.mediaId)].filter(Boolean);
    if (ids.length && mediaService) {
      const ok = await mediaService.existing(ids);
      if (ids.some((id) => !ok.has(Number(id)))) throw new HttpError(400, 'Có ảnh không còn tồn tại – tải lại ảnh rồi lưu');
    }
    const row = await db.withTransaction(async (c) => {
      const { rows } = await c.query(
        `INSERT INTO faculty_profiles (name, founded, location, phone, email, website_url, intro, orientations, achievements, people, cover_media_id, gallery, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?, ?::jsonb, ?)
         ON CONFLICT (name) DO UPDATE SET founded = EXCLUDED.founded, location = EXCLUDED.location, phone = EXCLUDED.phone, email = EXCLUDED.email,
           website_url = EXCLUDED.website_url, intro = EXCLUDED.intro, orientations = EXCLUDED.orientations, achievements = EXCLUDED.achievements,
           people = EXCLUDED.people, cover_media_id = EXCLUDED.cover_media_id, gallery = EXCLUDED.gallery, updated_by = EXCLUDED.updated_by, updated_at = now()
         RETURNING *`,
        [name, f.founded, f.location, f.phone, f.email, f.website_url, f.intro, JSON.stringify(f.orientations), JSON.stringify(f.achievements),
          JSON.stringify(f.people), f.cover_media_id, JSON.stringify(f.gallery), actor.id],
      );
      await auditRepository.insert(c, { actorId: actor.id, action: had[0] ? 'FACULTY_UPDATE' : 'FACULTY_CREATE', targetType: 'FACULTY', targetId: name, ip,
        payload: { people: f.people.length, gallery: f.gallery.length } });
      return rows[0];
    });
    broadcast('FACULTY_UPDATED', { name });
    return view(row, name);
  }

  /** Dán văn bản giới thiệu khoa -> các trường (chưa lưu). Cần khóa AI. */
  async function aiParse(text) {
    const body = String(text || '').trim();
    if (body.length < 30) throw new HttpError(400, 'Dán đoạn giới thiệu khoa dài hơn (ít nhất vài dòng)');
    if (!llm || (typeof llm.available === 'function' && !llm.available())) throw new HttpError(409, 'Chưa có khóa AI (tab Cài đặt AI). Không có AI: chép từng phần vào các ô bên dưới.');
    const res = await llm.generate({
      task: 'ANALYTICS', json: true, maxTokens: 2500, temperature: 0, timeoutMs: 60_000,
      system: 'Bạn tách thông tin giới thiệu một khoa của trường cao đẳng thành JSON. Chỉ lấy thông tin có trong văn bản, không bịa, giữ nguyên chữ có dấu. '
        + 'Trả JSON: {"founded":"ngày thành lập dạng dd/mm/yyyy hoặc như văn bản","location":"","phone":"","email":"","intro":"vị trí, chức năng (đoạn văn)",'
        + '"orientations":["mỗi ý định hướng phát triển"],"achievements":["thành tích nổi bật nếu có"],'
        + '"people":[{"group":"LEADER hoặc TEACHER","title":"chức vụ, vd Trưởng khoa","name":"họ tên kèm học vị"}]}',
      prompt: body.slice(0, 12000),
    });
    let j;
    try { j = JSON.parse(String(res.text).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new HttpError(502, 'AI trả kết quả không đọc được, hãy thử lại'); }
    const f = normalize({ ...j, people: j.people, websiteUrl: '' });
    return { founded: f.founded, location: f.location, phone: f.phone, email: f.email, intro: f.intro, orientations: f.orientations, achievements: f.achievements, people: f.people };
  }

  return { publicProfile, publicList, adminList, save, aiParse, GROUPS };
}

module.exports = { createFacultyService, GROUPS };
