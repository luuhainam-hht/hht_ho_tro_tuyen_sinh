'use strict';
/**
 * M3 – Cẩm nang tuyển sinh số: đọc majors + admission_items + FAQ đã duyệt của năm hiện hành.
 * Trạng thái lịch (đã qua / đang diễn ra / sắp tới) tính theo ngày Việt Nam tại thời điểm hỏi,
 * không dùng cột "tình trạng" chụp lúc thu thập dữ liệu (sẽ sai sau vài tuần).
 */
const { HttpError } = require('../utils/httpError');
const { normalizeVi } = require('../utils/textNormalize');
const { vnToday } = require('../utils/time');
const { LEVELS, LEVEL_LIST, AUDIENCES, TOPICS, COPY_TYPES } = require('../constants/catalog');
const majorRepository = require('../repositories/majorRepository');
const admissionItemRepository = require('../repositories/admissionItemRepository');
const majorProgramRepository = require('../repositories/majorProgramRepository');

function scheduleStatus(item, today) {
  if (!item.date_from && !item.date_to) return 'UNKNOWN';
  const from = item.date_from ? String(item.date_from).slice(0, 10) : null;
  const to = item.date_to ? String(item.date_to).slice(0, 10) : from;
  if (to && to < today) return 'PAST';
  if (from && from > today) return 'UPCOMING';
  return 'ONGOING';
}

/** Trạng thái chỉ tiêu cho trang công khai: chỉ báo còn bao nhiêu suất khi sắp hết/hết (không lộ số đã nhận). */
function publicQuota(q) {
  if (!q || q.status === 'NONE') return null;
  return { status: q.status, remaining: q.status === 'OK' ? null : q.remaining, limit: q.limit };
}

const mediaUrl = (id) => (id ? `/api/media/${id}` : null);
/** Ảnh của ngành: id ảnh -> URL công khai (bỏ mục hỏng). */
function withMedia(m) {
  const gallery = (Array.isArray(m.gallery) ? m.gallery : []).filter((g) => g && g.id).map((g) => ({ id: Number(g.id), url: mediaUrl(g.id), caption: g.caption || '' }));
  return { ...m, cover_url: mediaUrl(m.cover_media_id), gallery };
}

function createHandbookService({ db, configService, feeService = null, quotaService = null, siteContentService = null }) {
  const year = () => configService.get('CURRENT_ADMISSION_YEAR');

  async function listMajors({ level = null, faculty = null, q = null, support = null } = {}) {
    let rows = await majorRepository.listActive(db, { year: year(), level, faculty });
    if (q) {
      const nq = normalizeVi(q);
      rows = rows.filter((m) => normalizeVi(`${m.name} ${m.faculty} ${m.occupation_code || ''}`).includes(nq));
    }
    if (support === 'STATE') rows = rows.filter((m) => m.state_support);
    if (support === 'ENTERPRISE') rows = rows.filter((m) => m.enterprise_support);
    if (quotaService) {
      const st = await quotaService.statusMap(rows.map((m) => m.code));
      for (const m of rows) m.quota_status = publicQuota(st.get(m.code));
    }
    return rows.map((m) => ({ ...m, cover_url: mediaUrl(m.cover_media_id) }));
  }

  async function majorDetail(code) {
    const m = await majorRepository.findByCode(db, code);
    if (!m) throw new HttpError(404, 'Không tìm thấy ngành');
    const { rows: related } = await db.query(
      'SELECT code, name, levels FROM majors WHERE faculty = ? AND code <> ? AND is_active ORDER BY name LIMIT 8', [m.faculty, code],
    );
    delete m.riasec_profile;
    delete m.subject_weights;
    // Bảng thông tin tuyển sinh theo hệ + mục riêng của ngành (hồ sơ/đợt/liên hệ do Phòng Tuyển sinh, Khoa thêm).
    const [programs, items, fees, quota] = await Promise.all([
      majorProgramRepository.listByMajor(db, code),
      admissionItemRepository.listForMajor(db, year(), code),
      feeService ? feeService.forMajor(code) : null,
      quotaService ? quotaService.statusOf(code) : null,
    ]);
    return { ...withMedia(m), related, programs, items, fees, quota_status: publicQuota(quota) };
  }

  async function checklist({ audience, majorCode = null }) {
    if (!AUDIENCES[audience]) throw new HttpError(400, 'Đối tượng hồ sơ không hợp lệ');
    const items = await admissionItemRepository.list(db, { year: year(), kind: 'DOC_CHECKLIST', audience, majorCode });
    return items.map((i) => ({ ...i, copyTypeLabel: COPY_TYPES[i.copy_type] || null }));
  }

  async function schedule() {
    const today = vnToday();
    const items = await admissionItemRepository.list(db, { year: year(), kind: 'SCHEDULE' });
    return items.map((i) => ({ ...i, status: scheduleStatus(i, today) }));
  }

  const contacts = () => admissionItemRepository.list(db, { year: year(), kind: 'CONTACT' });

  /** Giải thích hệ đào tạo (SC, 9+, TC, CĐ) và loại hỗ trợ học phí (Nhà nước, Doanh nghiệp, Sinh viên). */
  async function info() {
    const rows = await admissionItemRepository.listInfo(db, year());
    const pick = (kind) => Object.fromEntries(rows.filter((r) => r.kind === kind && r.code).map((r) => [r.code, { title: r.title, detail: r.detail }]));
    return { levels: pick('LEVEL_INFO'), supports: pick('SUPPORT_INFO') };
  }
  const guideSteps = () => admissionItemRepository.list(db, { year: year(), kind: 'ONLINE_GUIDE_STEP' });

  async function faqByTopic() {
    const { rows } = await db.query(
      `SELECT id, code, topic, question, answer, source_codes, reliability FROM faq_entries
        WHERE status = 'APPROVED' AND admission_year = ? ORDER BY code NULLS LAST, id`,
      [year()],
    );
    return rows;
  }

  async function sources() {
    const { rows } = await db.query(
      `SELECT source_code, title, source_url, issued_date, status FROM kb_documents WHERE source_code IS NOT NULL ORDER BY source_code`,
    );
    return rows;
  }

  async function overview() {
    const [majors, faculties, sched] = await Promise.all([
      majorRepository.listActive(db, { year: year() }),
      majorRepository.faculties(db, year()),
      schedule(),
    ]);
    const { rows: q9 } = await db.query('SELECT COALESCE(SUM(COALESCE(quota_9plus_cs1,0) + COALESCE(quota_9plus_cs2,0)),0)::int AS n FROM majors WHERE is_active AND admission_year = ?', [year()]);
    return {
      majorCount: majors.length,
      faculties,
      levelCounts: Object.fromEntries(Object.keys(LEVELS).map((l) => [l, majors.filter((m) => m.levels.includes(l)).length])),
      quota9Plus: q9[0].n,
      ongoingSchedule: sched.filter((s) => s.status === 'ONGOING'),
      upcomingSchedule: sched.filter((s) => s.status === 'UPCOMING').slice(0, 3),
    };
  }

  const activeLevels = () => LEVEL_LIST.filter((l) => l.isActive !== false);
  const meta = () => ({
    levels: Object.fromEntries(activeLevels().map((l) => [l.code, LEVELS[l.code]])),
    levelList: activeLevels().map(({ code, abbr, shortName, name, description, educationLevels, nextLevels }) => ({ code, abbr, shortName, name, description, educationLevels, nextLevels: nextLevels || [] })),
    audiences: AUDIENCES, topics: TOPICS, copyTypes: COPY_TYPES, config: configService.getPublic(), admissionYear: year(),
    content: siteContentService ? siteContentService.publicMap() : {} });

  /**
   * Dữ liệu vẽ cây lộ trình học tập (trang Lộ trình + tab "Lộ trình" của ngành):
   * hệ (trình độ đầu vào được học, hệ học tiếp, thời gian học) + nếu chọn ngành: thời gian, nội dung học từng hệ, nghề nghiệp.
   */
  async function roadmap({ majorCode = null } = {}) {
    const levels = activeLevels().map((l) => ({
      code: l.code, abbr: l.abbr, shortName: l.shortName, name: l.name, description: l.description || '', educationLevels: l.educationLevels || [], nextLevels: l.nextLevels || [],
      roadmapNote: l.roadmapNote || '', roadmapDuration: l.roadmapDuration || '', universityPath: l.universityPath === true, roadmapSteps: l.roadmapSteps || [],
    }));
    const { rows: dur } = await db.query('SELECT level, mode() WITHIN GROUP (ORDER BY duration) AS d FROM major_programs WHERE duration IS NOT NULL GROUP BY level');
    const typical = Object.fromEntries(dur.map((r) => [r.level, r.d]));
    let major = null;
    if (majorCode) {
      const m = await majorRepository.findByCode(db, majorCode);
      if (!m) throw new HttpError(404, 'Không tìm thấy ngành');
      const programs = await majorProgramRepository.listByMajor(db, majorCode);
      major = {
        code: m.code, name: m.name, faculty: m.faculty, levels: m.levels, careerPaths: m.career_paths || [], salaryMin: m.salary_min, salaryMax: m.salary_max,
        jobPlacement: m.job_placement, placementNote: m.placement_note || '',
        programs: programs.map((p) => ({ level: p.level, duration: p.duration, studyContent: p.study_content || '', methods: p.methods || '' })),
      };
    }
    const { rows: majors } = await db.query('SELECT code, name, faculty, levels FROM majors WHERE is_active AND admission_year = ? AND cardinality(levels) > 0 ORDER BY faculty, name', [year()]);
    let layout = configService.getOr ? configService.getOr('ROADMAP_LAYOUT', {}) : configService.get('ROADMAP_LAYOUT');
    if (!layout || typeof layout !== 'object') layout = {};
    return { levels: levels.map((l) => ({ ...l, typicalDuration: typical[l.code] || null })), major, majors, layout };
  }

  const commonFees = () => (feeService ? feeService.common() : { items: [], total: 0, payable: [], reductions: [] });

  return { commonFees, listMajors, majorDetail, checklist, schedule, contacts, guideSteps, info, faqByTopic, sources, overview, meta, roadmap };
}

module.exports = { createHandbookService, scheduleStatus };
