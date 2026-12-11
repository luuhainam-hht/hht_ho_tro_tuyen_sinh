'use strict';
/**
 * Quản lý dữ liệu cẩm nang:
 *   /majors           – ngành học + bảng thông tin tuyển sinh theo hệ (MAJOR_MANAGE). Cán bộ Khoa chỉ thấy/sửa/thêm
 *                       ngành của KHOA MÌNH.
 *   /admission-items  – hồ sơ, đợt nhận hồ sơ, hướng dẫn, liên hệ, giải thích hệ/hỗ trợ học phí (ADMISSION_INFO).
 *                       Cán bộ Khoa xem mục chung (chỉ đọc) và thêm/sửa/xóa mục gắn với ngành của khoa mình.
 *   /contact-configs  – hotline, email, địa chỉ nộp hồ sơ, lời chào (CONTACT_CONFIG).
 * Mọi thay đổi ghi audit_logs và phát sự kiện realtime để trang quản trị khác tự tải lại.
 */
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { HttpError } = require('../utils/httpError');
const { requirePermission } = require('../middleware/auth');
const { LEVELS, COPY_TYPES, AUDIENCES } = require('../constants/catalog');
const { hasPermission } = require('../middleware/auth');
const { FACULTY_SCOPED_ROLES } = require('../constants/roles');
const majorRepository = require('../repositories/majorRepository');
const majorProgramRepository = require('../repositories/majorProgramRepository');
const admissionItemRepository = require('../repositories/admissionItemRepository');
const auditRepository = require('../repositories/auditRepository');

// Hệ tuyển sinh là danh mục sửa được -> đọc lại mỗi lần (không chốt lúc nạp mô-đun).
const levelCodes = () => Object.keys(LEVELS);
const ITEM_KINDS = ['DOC_CHECKLIST', 'SCHEDULE', 'ONLINE_GUIDE_STEP', 'CONTACT', 'LEVEL_INFO', 'SUPPORT_INFO'];
const MAJOR_CODE = /^[A-Za-z0-9._-]{2,30}$/;
/** Tham số liên hệ Phòng Tuyển sinh được sửa (không gồm tham số kỹ thuật như nhúng iframe, lưu dữ liệu). */
const CONTACT_KEYS = ['CONTACT_PAGE_TITLE', 'CONTACT_PAGE_INTRO', 'HOTLINE', 'ADMISSION_EMAIL', 'OFFICE_HOURS_TEXT', 'SUBMISSION_ADDRESS', 'OFFICIAL_REGISTER_URL', 'FANPAGE_URL', 'ZALO_OA_URL', 'FACULTY_PAGES', 'SCHOOL_NAME', 'CHAT_GREETING', 'HANDOFF_ENABLED'];

const scopedFaculty = (user) => (FACULTY_SCOPED_ROLES.includes(user.role) ? user.faculty : null);

/** Hỗ trợ học phí nhập "70%", "70", "30 %" -> chuẩn hóa "70%"; chữ tự do (ví dụ "theo NQ 57") giữ nguyên. */
function normalizeSupport(raw) {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const m = /^(\d{1,3})(?:[.,]\d+)?\s*%?$/.exec(s);
  if (m) {
    const n = Number(m[1]);
    if (n > 100) throw new HttpError(400, 'Mức hỗ trợ học phí không vượt quá 100%');
    return `${n}%`;
  }
  return s.slice(0, 100);
}

function majorFields(body, { creating = false } = {}) {
  const levels = body?.levels === undefined ? undefined : v.strArray(body, 'levels', { label: 'Hệ đào tạo', maxItems: 30 });
  if (levels && !levels.every((l) => levelCodes().includes(l))) throw new HttpError(400, 'Hệ đào tạo không hợp lệ');
  const fields = {
    name: v.str(body, 'name', { label: 'Tên ngành', max: 200, required: creating }) ?? undefined,
    faculty: v.str(body, 'faculty', { label: 'Khoa', max: 100, required: creating }) ?? undefined,
    description: v.str(body, 'description', { max: 3000 }) ?? undefined,
    levels,
    quota: v.int(body, 'quota', { min: 0, max: 100000 }) ?? undefined,
    quota_9plus_cs1: v.int(body, 'quota9PlusCs1', { min: 0, max: 100000 }) ?? undefined,
    quota_9plus_cs2: v.int(body, 'quota9PlusCs2', { min: 0, max: 100000 }) ?? undefined,
    tuition_per_month_min: v.int(body, 'tuitionPerMonthMin', { label: 'Học phí thấp nhất', min: 0, max: 100000000 }) ?? undefined,
    tuition_per_month_max: v.int(body, 'tuitionPerMonthMax', { label: 'Học phí cao nhất', min: 0, max: 100000000 }) ?? undefined,
    state_support: normalizeSupport(body?.stateSupport),
    enterprise_support: normalizeSupport(body?.enterpriseSupport),
    support_needs_verify: v.bool(body, 'supportNeedsVerify') ?? undefined,
    duration: v.str(body, 'duration', { max: 100 }) ?? undefined,
    is_active: v.bool(body, 'isActive') ?? undefined,
    internal_note: v.str(body, 'internalNote', { max: 1000 }) ?? undefined,
    // Giới hạn chỉ tiêu nhận hồ sơ (để trống = không giới hạn) và ngưỡng báo vàng riêng của ngành.
    quota_limit: body?.quotaLimit === '' || body?.quotaLimit === null ? null : (v.int(body, 'quotaLimit', { label: 'Giới hạn chỉ tiêu', min: 0, max: 100000 }) ?? undefined),
    quota_warn_at: body?.quotaWarnAt === '' || body?.quotaWarnAt === null ? null : (v.int(body, 'quotaWarnAt', { label: 'Báo vàng khi còn', min: 0, max: 100000 }) ?? undefined),
    // Hỗ trợ học phí: BY_TUITION = theo % trên học phí đã nhập ở bảng theo hệ; CUSTOM = cách tính khác (ghi bằng lời).
    support_mode: v.oneOf(body, 'supportMode', ['BY_TUITION', 'CUSTOM'], { label: 'Cách tính hỗ trợ học phí' }) ?? undefined,
    support_custom: body?.supportCustom === '' ? null : (v.str(body, 'supportCustom', { label: 'Cách tính hỗ trợ khác', max: 1000 }) ?? undefined),
    recommend_priority: v.bool(body, 'recommendPriority') ?? undefined,
  };
  // Ô chữ để trống = xóa nội dung (trước đây gửi chuỗi rỗng bị bỏ qua nên không xóa được ghi chú nội bộ).
  for (const [col, key] of [['internal_note', 'internalNote'], ['description', 'description'], ['duration', 'duration']]) {
    if (body?.[key] === '' || (body?.[key] !== undefined && body[key] !== null && String(body[key]).trim() === '')) fields[col] = col === 'description' ? '' : null;
  }
  if (body?.occupationCode !== undefined) {
    const oc = String(body.occupationCode ?? '').trim();
    if (oc && !MAJOR_CODE.test(oc)) throw new HttpError(400, 'Mã nghề chỉ gồm chữ, số, dấu chấm, gạch (2–30 ký tự)');
    fields.occupation_code = oc || null;
  }
  // Hệ được hỗ trợ học phí (rỗng = mọi hệ của ngành). Vd. ngành giảm học phí hệ CĐ nhưng hệ Liên thông không giảm.
  if (body?.supportLevels !== undefined) {
    const sl = v.strArray(body, 'supportLevels', { label: 'Hệ được hỗ trợ', maxItems: 30 });
    if (!sl.every((l) => levelCodes().includes(l))) throw new HttpError(400, 'Hệ được hỗ trợ không hợp lệ');
    fields.support_levels = [...new Set(sl)];
  }
  Object.assign(fields, detailFields(body));
  if (fields.support_mode === 'CUSTOM' && body?.supportCustom !== undefined && !fields.support_custom) throw new HttpError(400, 'Nhập cách tính hỗ trợ học phí khác (vd: miễn 100% học phí giai đoạn Trung cấp theo NĐ 81)');
  // Cho phép xóa trắng mức hỗ trợ (gửi chuỗi rỗng) – normalizeSupport trả null.
  if (body?.stateSupport === '') fields.state_support = null;
  if (body?.enterpriseSupport === '') fields.enterprise_support = null;
  const pct = (s) => { const m = /^(\d{1,3})%$/.exec(s || ''); return m ? Number(m[1]) : 0; };
  if (pct(fields.state_support) + pct(fields.enterprise_support) > 100) throw new HttpError(400, 'Tổng mức hỗ trợ Nhà nước + Doanh nghiệp vượt quá 100%');
  return fields;
}

const TRAINING_FORM_CODES = ['FULLTIME', 'WORK_STUDY', 'SHORT_COURSE'];
const WORK_STYLE_CODES = ['WORKSHOP', 'OFFICE', 'PEOPLE', 'OUTDOOR', 'CREATIVE'];
/** Danh sách chữ (mỗi phần tử một dòng): bỏ dòng trống, giới hạn số dòng và độ dài. */
function lines(body, key, label, { maxItems = 30, maxLength = 300 } = {}) {
  if (body?.[key] === undefined) return undefined;
  const raw = Array.isArray(body[key]) ? body[key] : String(body[key] || '').split('\n');
  const out = raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (out.length > maxItems) throw new HttpError(400, `${label}: tối đa ${maxItems} dòng`);
  const long = out.find((x) => x.length > maxLength);
  if (long) throw new HttpError(400, `${label}: mỗi dòng không quá ${maxLength} ký tự`);
  return out;
}
/**
 * Giới thiệu chi tiết ngành (trang chi tiết ngành – Phòng Tuyển sinh, Quản trị, Khoa, cán bộ tư vấn sửa):
 * điểm nổi bật, cơ hội việc làm, kỹ năng, chương trình học, cơ sở vật chất, thu nhập khởi điểm, tuyển dụng ngay,
 * hình thức đào tạo, môi trường làm việc, ảnh bìa + thư viện ảnh.
 */
function detailFields(body) {
  const f = {
    highlights: lines(body, 'highlights', 'Điểm nổi bật', { maxItems: 12 }),
    career_paths: lines(body, 'careerPaths', 'Cơ hội việc làm', { maxItems: 20 }),
    skills: lines(body, 'skills', 'Kỹ năng đạt được', { maxItems: 20 }),
    curriculum: lines(body, 'curriculum', 'Chương trình học', { maxItems: 40, maxLength: 500 }),
    facilities: body?.facilities === undefined ? undefined : (v.str(body, 'facilities', { label: 'Cơ sở vật chất', max: 3000 }) || ''),
    placement_note: body?.placementNote === undefined ? undefined : (v.str(body, 'placementNote', { label: 'Ghi chú tuyển dụng', max: 500 }) || ''),
    job_placement: v.bool(body, 'jobPlacement') ?? undefined,
    profile_is_sample: v.bool(body, 'profileIsSample') ?? undefined,
  };
  for (const [k, key, label] of [['salary_min', 'salaryMin', 'Thu nhập khởi điểm từ'], ['salary_max', 'salaryMax', 'Thu nhập khởi điểm đến']]) {
    if (body?.[key] === undefined) continue;
    f[k] = body[key] === '' || body[key] === null ? null : v.int(body, key, { label, min: 0, max: 500000000 });
  }
  if (f.salary_min && f.salary_max && f.salary_min > f.salary_max) throw new HttpError(400, 'Thu nhập khởi điểm: mức "từ" lớn hơn mức "đến"');
  if (body?.trainingForms !== undefined) {
    const t = v.strArray(body, 'trainingForms', { label: 'Hình thức đào tạo', maxItems: 3 });
    if (!t.every((x) => TRAINING_FORM_CODES.includes(x))) throw new HttpError(400, 'Hình thức đào tạo không hợp lệ');
    f.training_forms = t.length ? [...new Set(t)] : ['FULLTIME'];
  }
  if (body?.workStyles !== undefined) {
    const t = v.strArray(body, 'workStyles', { label: 'Môi trường làm việc', maxItems: 5 });
    if (!t.every((x) => WORK_STYLE_CODES.includes(x))) throw new HttpError(400, 'Môi trường làm việc không hợp lệ');
    f.work_styles = [...new Set(t)];
  }
  if (body?.coverMediaId !== undefined) f.cover_media_id = body.coverMediaId ? v.int(body, 'coverMediaId', { label: 'Ảnh bìa', min: 1 }) : null;
  if (body?.gallery !== undefined) {
    if (!Array.isArray(body.gallery) || body.gallery.length > 24) throw new HttpError(400, 'Thư viện ảnh tối đa 24 ảnh');
    f.gallery = body.gallery.map((g) => {
      const id = Number(g?.id);
      if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Ảnh trong thư viện không hợp lệ');
      return { id, caption: String(g.caption || '').trim().slice(0, 200) };
    });
  }
  // Cán bộ sửa giới thiệu / cơ hội việc làm = nội dung đã được hoàn thiện -> bỏ dòng "mang tính tham khảo" (trừ khi chọn giữ).
  if (f.profile_is_sample === undefined && (body?.description !== undefined || f.career_paths !== undefined)) f.profile_is_sample = false;
  return f;
}

/** Ảnh gắn vào ngành phải có thật trong media_files. */
async function assertMedia(mediaService, fields) {
  if (!mediaService) return;
  const ids = [fields.cover_media_id, ...(fields.gallery || []).map((g) => g.id)].filter(Boolean);
  if (!ids.length) return;
  const ok = await mediaService.existing(ids);
  if (ids.some((id) => !ok.has(Number(id)))) throw new HttpError(400, 'Có ảnh không còn tồn tại – tải lại ảnh rồi lưu');
}

/** Cột JSONB nhận chuỗi JSON (pg chuyển mảng JS thành mảng Postgres, không phải JSON). */
const JSONB_COLS = ['highlights', 'career_paths', 'skills', 'curriculum', 'gallery'];
function jsonbify(fields) {
  for (const k of JSONB_COLS) if (Array.isArray(fields[k])) fields[k] = JSON.stringify(fields[k]);
  return fields;
}

function itemFields(body, { creating = false } = {}) {
  const fields = {
    title: v.str(body, 'title', { label: 'Tiêu đề', max: 300, required: creating }) ?? undefined,
    detail: v.str(body, 'detail', { label: 'Nội dung', max: 3000 }) ?? undefined,
    audience: v.str(body, 'audience', { label: 'Đối tượng / nhóm', max: 120 }) ?? undefined,
    code: v.str(body, 'code', { label: 'Mã giấy tờ', max: 40 }) ?? undefined,
    note: v.str(body, 'note', { max: 1000 }) ?? undefined,
    is_mandatory: v.bool(body, 'isMandatory') ?? undefined,
    copy_type: v.oneOf(body, 'copyType', Object.keys(COPY_TYPES)) ?? undefined,
    quantity: v.int(body, 'quantity', { label: 'Số lượng', min: 1, max: 50 }) ?? undefined,
    order_no: v.int(body, 'orderNo', { label: 'Thứ tự', min: 0, max: 10000 }) ?? undefined,
    date_from: v.date(body, 'dateFrom') ?? undefined,
    date_to: v.date(body, 'dateTo') ?? undefined,
    is_active: v.bool(body, 'isActive') ?? undefined,
    major_code: v.str(body, 'majorCode', { label: 'Ngành áp dụng', max: 60 }) ?? undefined,
  };
  if (body?.majorCode === '' || body?.majorCode === null) fields.major_code = null; // áp dụng mọi ngành
  if (body?.detail === '') fields.detail = '';
  if (body?.dateFrom === '') fields.date_from = null;
  if (body?.dateTo === '') fields.date_to = null;
  if (fields.date_from && fields.date_to && fields.date_from > fields.date_to) throw new HttpError(400, 'Ngày bắt đầu phải trước ngày kết thúc');
  return fields;
}

/**
 * Bảng thông tin tuyển sinh theo hệ: [{ level, quotaCs1, quotaCs2, quotaCs3, duration, tuitionMin, tuitionMax,
 * tuitionNote, methods, note }]. Hệ có trong mảng = ngành có tuyển hệ đó.
 */
function programFields(body) {
  if (body?.programs === undefined) return undefined;
  const codes = levelCodes();
  if (!Array.isArray(body.programs) || body.programs.length > codes.length) throw new HttpError(400, 'Bảng thông tin tuyển sinh không hợp lệ');
  const seen = new Set();
  return body.programs.map((p) => {
    const level = v.oneOf(p, 'level', codes, { required: true, label: 'Hệ tuyển sinh' });
    if (seen.has(level)) throw new HttpError(400, 'Mỗi hệ chỉ khai báo một lần');
    seen.add(level);
    const name = majorProgramRepository.LEVEL_SHORT[level] || level;
    const q = (k, n) => v.int(p, k, { label: `Chỉ tiêu ${name} – Cơ sở ${n}`, min: 0, max: 100000 });
    const out = {
      level,
      quota_cs1: q('quotaCs1', 1), quota_cs2: q('quotaCs2', 2), quota_cs3: q('quotaCs3', 3),
      duration: v.str(p, 'duration', { label: `Thời gian học ${name}`, max: 150 }),
      tuition_min: v.int(p, 'tuitionMin', { label: `Học phí thấp nhất ${name}`, min: 0, max: 100000000 }),
      tuition_max: v.int(p, 'tuitionMax', { label: `Học phí cao nhất ${name}`, min: 0, max: 100000000 }),
      tuition_note: v.str(p, 'tuitionNote', { label: `Ghi chú học phí ${name}`, max: 300 }),
      methods: v.str(p, 'methods', { label: `Phương thức xét tuyển ${name}`, max: 500 }),
      note: v.str(p, 'note', { label: `Ghi chú ${name}`, max: 500 }),
      study_content: v.str(p, 'studyContent', { label: `Nội dung học ${name}`, max: 2000 }),
    };
    if (out.tuition_min !== null && out.tuition_max !== null && out.tuition_min > out.tuition_max) throw new HttpError(400, `Học phí ${name}: mức thấp nhất lớn hơn mức cao nhất`);
    return out;
  });
}

/** Lưu bảng theo hệ rồi đồng bộ majors.levels/duration/chỉ tiêu 9+/học phí (cùng transaction). */
async function savePrograms(c, code, programs) {
  if (programs === undefined) {
    // Bản giao diện cũ không gửi bảng: tạo bảng mặc định cho hệ vừa chọn (nếu chưa có).
    await majorProgramRepository.backfillMissing(c);
    return majorProgramRepository.listByMajor(c, code);
  }
  await majorProgramRepository.replaceForMajor(c, code, programs);
  return majorProgramRepository.syncMajorSummary(c, code);
}

const definedOnly = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));

/**
 * Mã giấy tờ (DOC_CHECKLIST) là khóa thí sinh tick khi đặt lịch: chữ in hoa không dấu, số, gạch dưới (2–40 ký tự).
 * Để trống -> tự sinh từ tên giấy tờ ("Giấy khám sức khỏe" -> GIAY_KHAM_SUC_KHOE).
 */
const DOC_CODE = /^[A-Z0-9_]{2,40}$/;
function slugDocCode(raw) {
  return String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'D')
    .toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36).replace(/_+$/, '');
}
function normalizeDocCode(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const code = slugDocCode(raw);
  if (!DOC_CODE.test(code)) throw new HttpError(400, 'Mã giấy tờ gồm 2–40 ký tự: chữ in hoa không dấu, số, gạch dưới (vd: GIAY_KHAM_SK)');
  return code;
}
function assertDocAudience(audience) {
  if (!AUDIENCES[audience]) throw new HttpError(400, `Đối tượng hồ sơ không hợp lệ (chọn: ${Object.values(AUDIENCES).join('; ')})`);
}

/** So sánh trước/sau để nhật ký ghi rõ trường nào đổi từ gì sang gì. */
function diff(before, after, keys) {
  const out = {};
  for (const k of keys) {
    const a = before?.[k] ?? null;
    const b = after?.[k] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { from: a, to: b };
  }
  return out;
}
const PROGRAM_KEYS = ['quota_cs1', 'quota_cs2', 'quota_cs3', 'duration', 'tuition_min', 'tuition_max', 'tuition_note', 'methods', 'note', 'study_content'];
function programDiff(before = [], after = []) {
  const b = Object.fromEntries(before.map((p) => [p.level, p]));
  const a = Object.fromEntries(after.map((p) => [p.level, p]));
  const out = {};
  for (const lv of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (!b[lv]) out[lv] = 'Thêm hệ';
    else if (!a[lv]) out[lv] = 'Bỏ hệ';
    else { const d = diff(b[lv], a[lv], PROGRAM_KEYS); if (Object.keys(d).length) out[lv] = d; }
  }
  return out;
}


/**
 * Đổi mã ngành (vd. tách "Du lịch" thành mã đầu 5 cho Trung cấp, đầu 6 cho Cao đẳng). Bảng theo hệ, kinh phí, lịch hẹn,
 * mục hồ sơ, câu hỏi chờ cán bộ đi theo mã mới (khóa ngoại ON UPDATE CASCADE); nguyện vọng đăng ký xét tuyển và
 * nhật ký chat được thay mã trong dữ liệu JSON/mảng.
 */
async function renameMajorCode(c, cur, newCode, { actor, ip }) {
  const { rows: dup } = await c.query('SELECT name FROM majors WHERE code = ?', [newCode]);
  if (dup[0]) throw new HttpError(409, `Mã ngành ${newCode} đang dùng cho ngành "${dup[0].name}". Đổi mã ngành đó trước hoặc chọn mã khác.`);
  const old = cur.code;
  await c.query('UPDATE majors SET code = ?, occupation_code = CASE WHEN occupation_code IS NULL OR occupation_code = ? THEN ? ELSE occupation_code END WHERE code = ?', [newCode, old, newCode, old]);
  await c.query('UPDATE chat_messages SET major_codes = array_replace(major_codes, ?, ?) WHERE ? = ANY(major_codes)', [old, newCode, old]);
  await c.query(
    `UPDATE online_registrations r SET wishes = (
        SELECT jsonb_agg(CASE WHEN w ->> 'majorCode' = ? THEN jsonb_set(w, '{majorCode}', to_jsonb(?::text)) ELSE w END ORDER BY i)
          FROM jsonb_array_elements(r.wishes) WITH ORDINALITY AS t(w, i))
      WHERE r.wishes @> ?::jsonb`,
    [old, newCode, JSON.stringify([{ majorCode: old }])],
  );
  await auditRepository.insert(c, { actorId: actor.id, action: 'MAJOR_RENAME_CODE', targetType: 'MAJOR', targetId: newCode, payload: { name: cur.name, from: old, to: newCode }, ip });
}

module.exports = function adminMajorRoutes({ db, configService, levelService, feeService, quotaService, mediaService = null, broadcast = () => {} }) {
  const r = express.Router();
  const year = () => configService.get('CURRENT_ADMISSION_YEAR');

  // ---------------- Ngành học ----------------
  const majors = express.Router();
  majors.use(requirePermission('MAJOR_MANAGE'));

  majors.get('/', ah(async (req, res) => {
    const fac = scopedFaculty(req.user);
    const all = await majorRepository.listAll(db);
    const shown = fac ? all.filter((m) => m.faculty === fac) : all;
    const programs = await majorProgramRepository.mapByMajors(db, shown.map((m) => m.code));
    const quota = quotaService ? await quotaService.statusMap(shown.map((m) => m.code)) : new Map();
    res.json({
      majors: shown.map((m) => ({ ...m, programs: programs.get(m.code) || [], quota_status: quota.get(m.code) || null })),
      scopeFaculty: fac, faculties: [...new Set(all.map((m) => m.faculty))].sort(),
      levels: levelService ? await levelService.listAll() : [],
      canDelete: hasPermission(req.user, 'MAJOR_DELETE'),
    });
  }));

  majors.post('/', ah(async (req, res) => {
    const fac = scopedFaculty(req.user);
    // Cán bộ Khoa luôn thêm ngành vào khoa của mình (bỏ qua khoa gửi lên).
    const fields = majorFields(fac ? { ...req.body, faculty: fac } : req.body, { creating: true });
    const programs = programFields(req.body);
    const code = v.str(req.body, 'code', { label: 'Mã ngành', required: true, max: 30, pattern: MAJOR_CODE, patternMessage: 'Mã ngành chỉ gồm chữ, số, dấu chấm, gạch (2–30 ký tự)' });
    await assertMedia(mediaService, fields);
    jsonbify(fields);
    const major = await db.withTransaction(async (c) => {
      const created = await majorRepository.insert(c, {
        ...definedOnly(fields), code, occupation_code: v.str(req.body, 'occupationCode', { max: 30 }) || code, admission_year: year(),
      });
      if (!created) {
        const { rows: dup } = await c.query('SELECT name FROM majors WHERE code = ?', [code]);
        throw new HttpError(409, `Mã ngành ${code} đang dùng cho ngành "${dup[0]?.name || '?'}". Nhập mã khác, hoặc vào Sửa ngành đó để đổi mã trước.`);
      }
      const saved = await savePrograms(c, code, programs);
      await auditRepository.insert(c, { actorId: req.user.id, action: 'MAJOR_CREATE', targetType: 'MAJOR', targetId: code, payload: { ...definedOnly(fields), programs }, ip: req.ip });
      return { ...(await majorRepository.findByCodeForUpdate(c, code)), programs: saved };
    });
    broadcast('CATALOG_UPDATED', { type: 'MAJOR', code });
    res.status(201).json({ major });
  }));

  majors.put('/:code', ah(async (req, res) => {
    const code = v.str(req.params, 'code', { required: true, max: 60 });
    const fields = majorFields(req.body);
    const programs = programFields(req.body);
    if (programs) delete fields.levels; // hệ tuyển sinh lấy theo bảng thông tin tuyển sinh
    await assertMedia(mediaService, fields);
    jsonbify(fields);
    const fac = scopedFaculty(req.user);
    if (fac && fields.faculty !== undefined && fields.faculty !== fac) throw new HttpError(403, 'Cán bộ Khoa không chuyển ngành sang khoa khác');
    const newCode = req.body?.newCode === undefined || String(req.body.newCode).trim() === code ? null
      : v.str(req.body, 'newCode', { label: 'Mã ngành mới', required: true, max: 30, pattern: MAJOR_CODE, patternMessage: 'Mã ngành chỉ gồm chữ, số, dấu chấm, gạch (2–30 ký tự)' });
    let finalCode = code;
    const major = await db.withTransaction(async (c) => {
      let cur = await majorRepository.findByCodeForUpdate(c, code);
      if (!cur) throw new HttpError(404, 'Không tìm thấy ngành');
      if (fac && cur.faculty !== fac) throw new HttpError(403, `Bạn chỉ được sửa ngành của khoa ${fac}`);
      if (newCode) {
        await renameMajorCode(c, cur, newCode, { actor: req.user, ip: req.ip });
        cur = await majorRepository.findByCodeForUpdate(c, newCode);
        finalCode = newCode;
      }
      return saveMajor(c, finalCode, cur);
    });
    broadcast('CATALOG_UPDATED', { type: 'MAJOR', code: finalCode, oldCode: newCode ? code : undefined });
    res.json({ major });

    async function saveMajor(c, code, cur) {
      const programsBefore = await majorProgramRepository.listByMajor(c, code);
      const merged = { state: fields.state_support !== undefined ? fields.state_support : cur.state_support, ent: fields.enterprise_support !== undefined ? fields.enterprise_support : cur.enterprise_support };
      const pct = (s) => { const m = /^(\d{1,3})%$/.exec(s || ''); return m ? Number(m[1]) : 0; };
      if (pct(merged.state) + pct(merged.ent) > 100) throw new HttpError(400, 'Tổng mức hỗ trợ Nhà nước + Doanh nghiệp vượt quá 100%');
      // Chỉ gửi bảng theo hệ (không sửa cột nào của majors) thì bỏ qua bước cập nhật majors.
      if (Object.keys(definedOnly(fields)).length || !programs) await majorRepository.update(c, code, fields);
      const saved = await savePrograms(c, code, programs);
      const after = await majorRepository.findByCodeForUpdate(c, code);
      const changes = diff(cur, after, ['name', 'faculty', 'description', 'state_support', 'enterprise_support', 'support_needs_verify', 'is_active', 'internal_note',
        'quota_limit', 'quota_warn_at', 'support_mode', 'support_custom', 'recommend_priority', 'levels', 'tuition_per_month_min', 'tuition_per_month_max',
        'highlights', 'career_paths', 'skills', 'curriculum', 'facilities', 'salary_min', 'salary_max', 'job_placement', 'placement_note', 'training_forms', 'work_styles',
        'cover_media_id', 'gallery', 'profile_is_sample', 'support_levels', 'occupation_code']);
      await auditRepository.insert(c, { actorId: req.user.id, action: 'MAJOR_UPDATE', targetType: 'MAJOR', targetId: code, payload: { name: after.name, changes, programs: programDiff(programsBefore, saved) }, ip: req.ip });
      return { ...after, programs: saved };
    }
  }));
  // Xóa ngành: còn lịch hẹn chưa xử lý thì phải xác nhận (force); lịch hẹn cũ giữ lại, chỉ bỏ liên kết ngành.
  majors.delete('/:code', requirePermission('MAJOR_DELETE'), ah(async (req, res) => {
    const code = v.str(req.params, 'code', { required: true, max: 60 });
    const force = v.bool(req.query, 'force', { fallback: false });
    const fac = scopedFaculty(req.user);
    const removed = await db.withTransaction(async (c) => {
      const cur = await majorRepository.findByCodeForUpdate(c, code);
      if (!cur) throw new HttpError(404, 'Không tìm thấy ngành');
      if (fac && cur.faculty !== fac) throw new HttpError(403, `Bạn chỉ được xóa ngành của khoa ${fac}`);
      const { rows } = await c.query("SELECT COUNT(*)::int AS n FROM appointments WHERE major_code = ? AND status IN ('BOOKED', 'CHECKED_IN')", [code]);
      if (rows[0].n && !force) {
        throw Object.assign(new HttpError(409, `Ngành "${cur.name}" còn ${rows[0].n} lịch hẹn chưa xử lý. Nếu vẫn xóa, các lịch hẹn này giữ nguyên nhưng không còn gắn ngành.`, 'MAJOR_HAS_APPOINTMENTS'), { details: { appointments: rows[0].n } });
      }
      const programs = await majorProgramRepository.listByMajor(c, code);
      await majorRepository.remove(c, code);
      await auditRepository.insert(c, { actorId: req.user.id, action: 'MAJOR_DELETE', targetType: 'MAJOR', targetId: code, payload: { name: cur.name, faculty: cur.faculty, levels: cur.levels, programs, openAppointments: rows[0].n }, ip: req.ip });
      return cur;
    });
    broadcast('CATALOG_UPDATED', { type: 'MAJOR', code });
    res.json({ ok: true, name: removed.name });
  }));
  r.use('/majors', majors);

  // ---------------- Hệ tuyển sinh ----------------
  const levels = express.Router();
  levels.get('/', requirePermission('MAJOR_MANAGE'), ah(async (req, res) => res.json({
    levels: await levelService.listAll(), usage: await levelService.usage(), canManage: hasPermission(req.user, 'LEVEL_MANAGE'),
  })));
  // Bố cục sơ đồ lộ trình (kéo ô, khoảng cách) – Phòng Tuyển sinh chỉnh ở tab Lộ trình học tập.
  levels.put('/roadmap-layout', requirePermission('LEVEL_MANAGE'), ah(async (req, res) => {
    const row = await configService.update('ROADMAP_LAYOUT', JSON.stringify(req.body?.layout ?? {}), { actorId: req.user.id, ip: req.ip, reason: 'Bố cục sơ đồ lộ trình' });
    res.json({ layout: JSON.parse(row.value) });
  }));
  levels.post('/', requirePermission('LEVEL_MANAGE'), ah(async (req, res) => res.status(201).json({ level: await levelService.create(req.body, { actor: req.user, ip: req.ip }) })));
  levels.put('/:code', requirePermission('LEVEL_MANAGE'), ah(async (req, res) => res.json({ level: await levelService.update(v.str(req.params, 'code', { required: true, max: 30 }), req.body, { actor: req.user, ip: req.ip }) })));
  levels.delete('/:code', requirePermission('LEVEL_MANAGE'), ah(async (req, res) => res.json(await levelService.remove(v.str(req.params, 'code', { required: true, max: 30 }), { actor: req.user, ip: req.ip }))));
  r.use('/levels', levels);

  // ---------------- Kinh phí nhập học ----------------
  const fees = express.Router();
  fees.use(requirePermission('FEE_MANAGE'));
  const feeCtx = async (req) => ({ actor: req.user, ip: req.ip, scopeMajors: await facultyMajorCodes(db, req.user) });
  fees.get('/', ah(async (req, res) => {
    const own = await facultyMajorCodes(db, req.user);
    const items = await feeService.list({ includeInactive: true, all: true });
    const { rows: majorList } = await db.query('SELECT code, name, faculty FROM majors ORDER BY faculty, name');
    res.json({
      items: items.map((i) => ({ ...i, can_edit: !own || own.has(i.major_code) })),
      majors: own ? majorList.filter((m) => own.has(m.code)) : majorList,
      allMajors: majorList, kinds: feeService.KINDS, levels: await levelService.listAll(), scopeFaculty: scopedFaculty(req.user),
    });
  }));
  fees.post('/', ah(async (req, res) => res.status(201).json({ item: await feeService.create(req.body, await feeCtx(req)) })));
  fees.put('/:id', ah(async (req, res) => res.json({ item: await feeService.update(v.idParam(req.params), req.body, await feeCtx(req)) })));
  fees.delete('/:id', ah(async (req, res) => res.json(await feeService.remove(v.idParam(req.params), await feeCtx(req)))));
  r.use('/fees', fees);

  // ---------------- Mục cẩm nang: hồ sơ, đợt nhận hồ sơ, liên hệ, giải thích hệ… ----------------
  const items = express.Router();
  items.use(requirePermission('ADMISSION_INFO'));

  /**
   * Phạm vi của Cán bộ Khoa: chỉ thao tác mục gắn với ngành thuộc khoa mình (major_code), không sửa mục chung
   * và không sửa giải thích hệ/hỗ trợ học phí. Trả null nếu người dùng không bị giới hạn theo khoa.
   */
  async function facultyMajorCodes(c, user) {
    const fac = scopedFaculty(user);
    if (!fac) return null;
    const { rows } = await c.query('SELECT code FROM majors WHERE faculty = ?', [fac]);
    return new Set(rows.map((x) => x.code));
  }
  const FACULTY_KINDS = ['DOC_CHECKLIST', 'SCHEDULE', 'ONLINE_GUIDE_STEP', 'CONTACT'];
  function assertFacultyItem(own, { kind, majorCode }) {
    if (!own) return;
    if (!FACULTY_KINDS.includes(kind)) throw new HttpError(403, 'Cán bộ Khoa không sửa phần giải thích hệ đào tạo/hỗ trợ học phí');
    if (!majorCode || !own.has(majorCode)) throw new HttpError(403, 'Cán bộ Khoa chỉ thêm/sửa mục gắn với ngành của khoa mình');
  }
  async function assertMajorExists(c, majorCode) {
    if (majorCode && !(await majorRepository.findByCode(c, majorCode))) throw new HttpError(400, 'Ngành áp dụng không tồn tại');
  }
  /** Danh mục giấy tờ quyết định thí sinh có được đặt lịch -> chỉ Phòng Tuyển sinh và Quản trị hệ thống sửa. */
  function assertDocManager(user, kind) {
    if (kind === 'DOC_CHECKLIST' && !hasPermission(user, 'DOC_CHECKLIST_MANAGE')) {
      throw new HttpError(403, 'Chỉ Phòng Tuyển sinh và Quản trị hệ thống được sửa danh mục giấy tờ cần chuẩn bị');
    }
  }
  /** Mã giấy tờ không trùng trong cùng đối tượng + năm tuyển sinh (trùng -> checkbox của hai giấy dính nhau). */
  async function docCodeTaken(c, { audience, code, exceptId = null }) {
    const { rows } = await c.query(
      `SELECT 1 FROM admission_items WHERE kind = 'DOC_CHECKLIST' AND admission_year = ? AND audience = ? AND code = ?
         AND (?::bigint IS NULL OR id <> ?) LIMIT 1`, [year(), audience, code, exceptId, exceptId],
    );
    return rows.length > 0;
  }
  async function resolveDocCode(c, { audience, code, title, exceptId = null }) {
    if (code) {
      if (await docCodeTaken(c, { audience, code, exceptId })) throw new HttpError(409, `Mã giấy tờ ${code} đã có trong danh mục của đối tượng này`);
      return code;
    }
    const base = slugDocCode(title) || 'GIAY_TO';
    const seed = DOC_CODE.test(base) ? base : `GT_${base}`.slice(0, 36);
    for (let n = 1; n < 100; n += 1) {
      const candidate = n === 1 ? seed : `${seed}_${n}`;
      if (!(await docCodeTaken(c, { audience, code: candidate, exceptId }))) return candidate;
    }
    throw new HttpError(409, 'Không tự sinh được mã giấy tờ, vui lòng nhập mã');
  }

  items.get('/', ah(async (req, res) => {
    const all = await admissionItemRepository.listAllForAdmin(db, year());
    const own = await facultyMajorCodes(db, req.user);
    const { rows: majorList } = await db.query(
      own ? 'SELECT code, name, faculty FROM majors WHERE faculty = ? ORDER BY name' : 'SELECT code, name, faculty FROM majors ORDER BY faculty, name',
      own ? [scopedFaculty(req.user)] : [],
    );
    const canManageDocs = hasPermission(req.user, 'DOC_CHECKLIST_MANAGE');
    res.json({
      items: all.map((i) => ({
        ...i,
        can_edit: i.kind === 'DOC_CHECKLIST' ? canManageDocs : !own || (FACULTY_KINDS.includes(i.kind) && own.has(i.major_code)),
      })),
      majors: majorList, scopeFaculty: scopedFaculty(req.user), canManageDocs,
    });
  }));

  items.post('/', ah(async (req, res) => {
    const kind = v.oneOf(req.body, 'kind', ITEM_KINDS, { required: true, label: 'Loại mục' });
    const fields = itemFields(req.body, { creating: true });
    assertDocManager(req.user, kind);
    const item = await db.withTransaction(async (c) => {
      assertFacultyItem(await facultyMajorCodes(c, req.user), { kind, majorCode: fields.major_code });
      await assertMajorExists(c, fields.major_code);
      if (kind === 'DOC_CHECKLIST') {
        assertDocAudience(fields.audience);
        fields.code = await resolveDocCode(c, { audience: fields.audience, code: normalizeDocCode(fields.code), title: fields.title });
      }
      const created = await admissionItemRepository.insert(c, { ...definedOnly(fields), kind, admission_year: year() });
      await auditRepository.insert(c, { actorId: req.user.id, action: 'ADMISSION_ITEM_CREATE', targetType: 'ADMISSION_ITEM', targetId: created.id, payload: { kind, title: created.title }, ip: req.ip });
      return created;
    });
    broadcast('CATALOG_UPDATED', { type: 'ADMISSION_ITEM', kind });
    res.status(201).json({ item });
  }));

  items.put('/:id', ah(async (req, res) => {
    const id = v.idParam(req.params);
    const fields = itemFields(req.body);
    const item = await db.withTransaction(async (c) => {
      const cur = await admissionItemRepository.findByIdForUpdate(c, id);
      if (!cur) throw new HttpError(404, 'Không tìm thấy mục');
      assertDocManager(req.user, cur.kind);
      const own = await facultyMajorCodes(c, req.user);
      assertFacultyItem(own, { kind: cur.kind, majorCode: cur.major_code });
      if (cur.kind === 'DOC_CHECKLIST') {
        const audience = fields.audience !== undefined ? fields.audience : cur.audience;
        assertDocAudience(audience);
        const wanted = fields.code !== undefined ? normalizeDocCode(fields.code) : cur.code;
        // Xóa trắng mã khi sửa -> giữ mã cũ (mã là khóa thí sinh đã tick, không để rỗng).
        const code = await resolveDocCode(c, { audience, code: wanted || cur.code, title: fields.title || cur.title, exceptId: id });
        if (code !== cur.code) fields.code = code; else delete fields.code;
      }
      if (fields.major_code !== undefined) { assertFacultyItem(own, { kind: cur.kind, majorCode: fields.major_code }); await assertMajorExists(c, fields.major_code); }
      const from = fields.date_from !== undefined ? fields.date_from : cur.date_from && String(cur.date_from).slice(0, 10);
      const to = fields.date_to !== undefined ? fields.date_to : cur.date_to && String(cur.date_to).slice(0, 10);
      if (from && to && from > to) throw new HttpError(400, 'Ngày bắt đầu phải trước ngày kết thúc');
      const u = await admissionItemRepository.update(c, id, fields);
      await auditRepository.insert(c, { actorId: req.user.id, action: 'ADMISSION_ITEM_UPDATE', targetType: 'ADMISSION_ITEM', targetId: id, payload: definedOnly(fields), ip: req.ip });
      return u;
    });
    broadcast('CATALOG_UPDATED', { type: 'ADMISSION_ITEM', kind: item.kind });
    res.json({ item });
  }));

  items.delete('/:id', ah(async (req, res) => {
    const id = v.idParam(req.params);
    const removed = await db.withTransaction(async (c) => {
      const cur = await admissionItemRepository.findByIdForUpdate(c, id);
      if (!cur) throw new HttpError(404, 'Không tìm thấy mục');
      assertDocManager(req.user, cur.kind);
      assertFacultyItem(await facultyMajorCodes(c, req.user), { kind: cur.kind, majorCode: cur.major_code });
      await admissionItemRepository.remove(c, id);
      await auditRepository.insert(c, { actorId: req.user.id, action: 'ADMISSION_ITEM_DELETE', targetType: 'ADMISSION_ITEM', targetId: id, payload: { kind: cur.kind, title: cur.title, detail: cur.detail }, ip: req.ip });
      return cur;
    });
    broadcast('CATALOG_UPDATED', { type: 'ADMISSION_ITEM', kind: removed.kind });
    res.json({ ok: true });
  }));
  r.use('/admission-items', items);

  // ---------------- Thông tin liên hệ chung ----------------
  const contact = express.Router();
  contact.use(requirePermission('CONTACT_CONFIG'));
  contact.get('/', (_req, res) => res.json({ configs: configService.list().filter((cfg) => CONTACT_KEYS.includes(cfg.key)) }));
  contact.put('/:key', ah(async (req, res) => {
    const key = v.oneOf(req.params, 'key', CONTACT_KEYS, { required: true, label: 'Tham số' });
    const row = await configService.update(key, v.str(req.body, 'value', { label: 'Giá trị', max: 2000 }) ?? '', { actorId: req.user.id, ip: req.ip });
    res.json({ config: { key: row.key, value: row.value } });
  }));
  r.use('/contact-configs', contact);
  return r;
};

module.exports.normalizeSupport = normalizeSupport;
module.exports.programFields = programFields;
module.exports.CONTACT_KEYS = CONTACT_KEYS;
