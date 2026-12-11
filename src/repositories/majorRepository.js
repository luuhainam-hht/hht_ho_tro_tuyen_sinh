'use strict';
const { updateWhitelisted } = require('../utils/sqlUpdate');

const UPDATABLE = new Set(['name', 'occupation_code', 'faculty', 'levels', 'description', 'quota', 'quota_9plus_cs1', 'quota_9plus_cs2',
  'tuition_per_month_min', 'tuition_per_month_max', 'state_support', 'enterprise_support', 'support_needs_verify', 'duration',
  'quota_limit', 'quota_warn_at', 'support_mode', 'support_custom', 'recommend_priority',
  'admission_methods', 'career_paths', 'skills', 'work_styles', 'riasec_profile', 'subject_weights', 'profile_is_sample', 'internal_note', 'is_active',
  'support_levels', 'highlights', 'curriculum', 'facilities', 'salary_min', 'salary_max', 'job_placement', 'placement_note', 'training_forms', 'cover_media_id', 'gallery']);

// Cột trả cho trang công khai (không có internal_note).
const PUBLIC_COLUMNS = `code, occupation_code, name, faculty, levels, levels_latest, listed_in_latest_table, description, quota,
  quota_9plus_cs1, quota_9plus_cs2, tuition_per_month_min, tuition_per_month_max, state_support, enterprise_support,
  support_needs_verify, duration, admission_methods, career_paths, skills, work_styles, source_codes, profile_is_sample,
  quota_limit, support_mode, support_custom, support_levels, highlights, curriculum, facilities, salary_min, salary_max, job_placement, placement_note,
  training_forms, cover_media_id, gallery`;

async function listActive(c, { year, level = null, faculty = null } = {}) {
  const { rows } = await c.query(
    `SELECT ${PUBLIC_COLUMNS} FROM majors
      WHERE is_active AND admission_year = ?
        AND (?::text IS NULL OR ? = ANY(levels))
        AND (?::text IS NULL OR faculty = ?)
      ORDER BY faculty, name`,
    [year, level, level, faculty, faculty],
  );
  return rows;
}

const findByCode = async (c, code) => (await c.query(`SELECT ${PUBLIC_COLUMNS}, riasec_profile, subject_weights FROM majors WHERE code = ?`, [code])).rows[0] || null;
const findByCodeForUpdate = async (c, code) => (await c.query('SELECT * FROM majors WHERE code = ? FOR UPDATE', [code])).rows[0] || null;
const listForScoring = async (c, year) => (await c.query(
  `SELECT m.code, m.name, m.faculty, m.levels, m.riasec_profile, m.subject_weights, m.work_styles, m.state_support, m.enterprise_support,
          m.duration, m.career_paths, m.recommend_priority,
          COALESCE(m.quota_limit, (SELECT SUM(COALESCE(p.quota_cs1, 0) + COALESCE(p.quota_cs2, 0) + COALESCE(p.quota_cs3, 0)) FROM major_programs p WHERE p.major_code = m.code), 0)::int AS total_quota
     FROM majors m WHERE m.is_active AND m.admission_year = ? AND cardinality(m.levels) > 0`, [year],
)).rows;
/** Thêm ngành mới (Phòng Tuyển sinh/Khoa). Trả null khi trùng mã. */
async function insert(c, fields) {
  const cols = Object.keys(fields).filter((k) => k === 'code' || k === 'occupation_code' || k === 'admission_year' || UPDATABLE.has(k));
  const { rows } = await c.query(
    `INSERT INTO majors (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT (code) DO NOTHING RETURNING *`,
    cols.map((k) => fields[k]),
  );
  return rows[0] || null;
}

const listAll = async (c) => (await c.query('SELECT * FROM majors ORDER BY faculty, name')).rows;
const update = (c, code, fields) => updateWhitelisted(c, { table: 'majors', idColumn: 'code', id: code, fields, allowed: UPDATABLE });
const faculties = async (c, year) => (await c.query(
  'SELECT faculty, COUNT(*)::int AS n FROM majors WHERE is_active AND admission_year = ? GROUP BY faculty ORDER BY faculty', [year],
)).rows;

/** Xóa ngành (mục cẩm nang gắn ngành -> SET NULL, bảng theo hệ/kinh phí riêng -> xóa theo). */
const remove = (c, code) => c.query('DELETE FROM majors WHERE code = ?', [code]);

module.exports = { remove, listActive, findByCode, findByCodeForUpdate, listForScoring, listAll, insert, update, faculties, PUBLIC_COLUMNS };
