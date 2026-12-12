'use strict';
/**
 * Thí sinh tiềm năng: gom mọi người đã để lại số điện thoại (đăng ký xét tuyển, đặt lịch, hỏi cán bộ, đăng ký sự kiện)
 * thành MỘT dòng mỗi số điện thoại. Giai đoạn tự suy ra từ dữ liệu (đã nộp hồ sơ, đã được liên hệ…) cho tới khi cán bộ
 * đặt tay ở bảng prospects; điểm học tập (nếu thí sinh khai) cho nhãn tiềm năng.
 * Gửi Zalo hàng loạt: chỉ người đã đồng ý nhận liên hệ, theo mẫu ZNS đã duyệt, giới hạn số tin mỗi lần.
 */
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const { templateData } = require('../utils/templateData');

const STAGES = Object.freeze({
  NEW: 'Mới quan tâm', CONTACTED: 'Đã liên hệ', INTERESTED: 'Đang cân nhắc', REGISTERED: 'Đã đăng ký / nộp hồ sơ', ENROLLED: 'Đã nhập học', LOST: 'Không theo nữa',
});
const KIND_VI = { REG: 'Đăng ký xét tuyển', APPT: 'Đặt lịch nộp hồ sơ', CONSULT: 'Hỏi cán bộ', EVENT: 'Đăng ký sự kiện' };

const BASE = `
  WITH touches AS (
    SELECT phone, full_name AS name, email, academic_score AS score, created_at, 'REG' AS kind, consent, wishes -> 0 ->> 'majorName' AS major, source,
           CASE status WHEN 'CONFIRMED' THEN 3 WHEN 'CONTACTED' THEN 2 ELSE 1 END AS lvl
      FROM online_registrations WHERE phone IS NOT NULL AND status <> 'CANCELLED'
    UNION ALL
    SELECT a.contact_phone, a.contact_name, a.contact_email, a.academic_score, a.created_at, 'APPT', a.consent, m.name, a.source,
           CASE WHEN a.status IN ('CHECKED_IN', 'COMPLETED') THEN 3 ELSE 1 END
      FROM appointments a LEFT JOIN majors m ON m.code = a.major_code WHERE a.contact_phone IS NOT NULL
    UNION ALL
    SELECT h.contact_phone, h.contact_name, h.contact_email, NULL, h.created_at, 'CONSULT', h.consent, m.name, h.source,
           CASE WHEN h.answered_at IS NOT NULL THEN 2 ELSE 1 END
      FROM handoff_requests h LEFT JOIN majors m ON m.code = h.major_code WHERE h.contact_phone IS NOT NULL
    UNION ALL
    SELECT r.phone, r.full_name, r.email, NULL, r.created_at, 'EVENT', r.consent, e.title, r.source, CASE WHEN r.status = 'ATTENDED' THEN 2 ELSE 1 END
      FROM event_registrations r JOIN admission_events e ON e.id = r.event_id WHERE r.phone IS NOT NULL AND r.status <> 'CANCELLED'
  ), agg AS (
    SELECT phone,
           (array_agg(name ORDER BY created_at DESC) FILTER (WHERE name IS NOT NULL))[1] AS name,
           (array_agg(email ORDER BY created_at DESC) FILTER (WHERE email IS NOT NULL))[1] AS email,
           max(score) AS score, min(created_at) AS first_at, max(created_at) AS last_at, bool_or(consent) AS consent,
           array_agg(DISTINCT kind) AS kinds, COUNT(*)::int AS touches,
           (array_agg(major ORDER BY created_at DESC) FILTER (WHERE major IS NOT NULL AND kind <> 'EVENT'))[1] AS major,
           (array_agg(source ORDER BY created_at) FILTER (WHERE source IS NOT NULL))[1] AS source,
           max(lvl) AS lvl
      FROM touches GROUP BY phone
  )
  SELECT a.*, p.note, p.assigned_to, s.full_name AS assigned_name, p.last_contact_at, p.stage AS manual_stage,
         COALESCE(p.stage, CASE a.lvl WHEN 3 THEN 'REGISTERED' WHEN 2 THEN 'CONTACTED' ELSE 'NEW' END) AS stage
    FROM agg a LEFT JOIN prospects p ON p.phone = a.phone LEFT JOIN staff s ON s.id = p.assigned_to`;

function createProspectService({ db, configService, zalo = null, logger = console }) {
  const cfg = (k, d) => configService.getOr(k, d);

  function where(f = {}) {
    const conds = []; const args = [];
    if (f.stage) { conds.push('stage = ?'); args.push(f.stage); }
    const hi = Number(cfg('PROSPECT_HIGH_SCORE', 8)); const good = Number(cfg('PROSPECT_GOOD_SCORE', 6.5));
    if (f.potential === 'HIGH') { conds.push('score >= ?'); args.push(hi); }
    if (f.potential === 'GOOD') { conds.push('score >= ? AND score < ?'); args.push(good, hi); }
    if (f.potential === 'LOW') { conds.push('score < ?'); args.push(good); }
    if (f.potential === 'NONE') conds.push('score IS NULL');
    if (f.source) { conds.push(`COALESCE(source, 'direct') = ?`); args.push(f.source); }
    if (f.kind) { conds.push('? = ANY(kinds)'); args.push(f.kind); }
    if (f.mine && f.actorId) { conds.push('assigned_to = ?'); args.push(f.actorId); }
    if (f.consent) conds.push('consent');
    if (f.q) {
      const like = `%${String(f.q).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push('(name ILIKE ? OR phone LIKE ? OR email ILIKE ? OR major ILIKE ?)');
      args.push(like, `%${String(f.q).replace(/\D/g, '') || '§'}%`, like, like);
    }
    return { sql: conds.length ? `WHERE ${conds.join(' AND ')}` : '', args };
  }
  const ORDER = { recent: 'last_at DESC', score: 'score DESC NULLS LAST, last_at DESC', touches: 'touches DESC, last_at DESC' };

  async function list(f = {}, { limit = 50, offset = 0 } = {}) {
    const w = where(f);
    const order = ORDER[f.sort] || ORDER.recent;
    const { rows } = await db.query(`SELECT * FROM (${BASE}) x ${w.sql} ORDER BY ${order} LIMIT ? OFFSET ?`, [...w.args, limit, offset]);
    const { rows: [{ n }] } = await db.query(`SELECT COUNT(*)::int AS n FROM (${BASE}) x ${w.sql}`, w.args);
    const { rows: counts } = await db.query(`SELECT stage, COUNT(*)::int AS n FROM (${BASE}) x GROUP BY stage`);
    return { total: n, items: rows.map(view), counts: Object.fromEntries(counts.map((c) => [c.stage, c.n])), stages: STAGES };
  }
  const view = (r) => ({ ...r, score: r.score === null ? null : Number(r.score), kindsLabel: (r.kinds || []).map((k) => KIND_VI[k] || k) });

  async function exportRows(f, { actor, ip }) {
    const w = where(f);
    const { rows } = await db.query(`SELECT * FROM (${BASE}) x ${w.sql} ORDER BY ${ORDER[f.sort] || ORDER.recent} LIMIT 20000`, w.args);
    await auditRepository.insert(db, { actorId: actor.id, action: 'PROSPECT_EXPORT', targetType: 'PROSPECT', ip, payload: { count: rows.length, filter: { ...f, actorId: undefined } } });
    return rows.map(view);
  }

  /** Dòng thời gian một thí sinh: mọi lần đăng ký/đặt lịch/hỏi/sự kiện. */
  async function timeline(phone) {
    const { rows } = await db.query(
      `SELECT 'REG' AS kind, code AS ref, status, created_at, wishes -> 0 ->> 'majorName' AS detail FROM online_registrations WHERE phone = ?
       UNION ALL SELECT 'APPT', a.code, a.status, a.created_at, m.name FROM appointments a LEFT JOIN majors m ON m.code = a.major_code WHERE a.contact_phone = ?
       UNION ALL SELECT 'CONSULT', h.id::text, h.status, h.created_at, left(h.question, 160) FROM handoff_requests h WHERE h.contact_phone = ?
       UNION ALL SELECT 'EVENT', r.id::text, r.status, r.created_at, e.title FROM event_registrations r JOIN admission_events e ON e.id = r.event_id WHERE r.phone = ?
       ORDER BY created_at DESC LIMIT 50`, [phone, phone, phone, phone],
    );
    return rows.map((r) => ({ ...r, kindLabel: KIND_VI[r.kind] }));
  }

  async function update(phone, { stage, note, assignedTo }, { actor, ip }) {
    if (stage !== undefined && stage !== null && !STAGES[stage]) throw new HttpError(400, 'Giai đoạn không hợp lệ');
    const { rows: exists } = await db.query(`SELECT 1 FROM (${BASE}) x WHERE phone = ?`, [phone]);
    if (!exists[0]) throw new HttpError(404, 'Không tìm thấy thí sinh với số điện thoại này');
    const { rows } = await db.query(
      `INSERT INTO prospects (phone, stage, note, assigned_to, last_contact_at, updated_by)
       VALUES (?, COALESCE(?, 'NEW'), COALESCE(?, ''), ?, CASE WHEN ? IN ('CONTACTED', 'INTERESTED') THEN now() END, ?)
       ON CONFLICT (phone) DO UPDATE SET
         stage = COALESCE(?, prospects.stage), note = COALESCE(?, prospects.note),
         assigned_to = CASE WHEN ? THEN ? ELSE prospects.assigned_to END,
         last_contact_at = CASE WHEN ? IN ('CONTACTED', 'INTERESTED') AND ? IS DISTINCT FROM prospects.stage THEN now() ELSE prospects.last_contact_at END,
         updated_by = ?, updated_at = now()
       RETURNING *`,
      [phone, stage ?? null, note ?? null, assignedTo ?? null, stage ?? null, actor.id,
        stage ?? null, note ?? null, assignedTo !== undefined, assignedTo ?? null, stage ?? null, stage ?? null, actor.id],
    );
    await auditRepository.insert(db, { actorId: actor.id, action: 'PROSPECT_UPDATED', targetType: 'PROSPECT', targetId: `***${String(phone).slice(-4)}`, ip, payload: { stage, noteChanged: note !== undefined, assignedTo } });
    return rows[0];
  }

  /**
   * Gửi Zalo hàng loạt theo mẫu ZALO_ZNS_CAMPAIGN_TEMPLATE_ID cho danh sách SĐT đã chọn (chỉ người đã đồng ý).
   * Gửi tuần tự, dừng ở CAMPAIGN_MAX_PER_SEND; mỗi tin ghi vào nhật ký tin Zalo/SMS.
   */
  async function sendCampaign(phones, { actor, ip }) {
    const tpl = cfg('ZALO_ZNS_CAMPAIGN_TEMPLATE_ID', '');
    if (!tpl) throw new HttpError(409, 'Chưa có mẫu tin Zalo gửi hàng loạt (Cấu hình › ZALO_ZNS_CAMPAIGN_TEMPLATE_ID)');
    if (!zalo) throw new HttpError(409, 'Chưa kết nối Zalo OA');
    const max = cfg('CAMPAIGN_MAX_PER_SEND', 200);
    const uniq = [...new Set(phones)].slice(0, max);
    if (!uniq.length) throw new HttpError(400, 'Chưa chọn thí sinh nào');
    const { rows } = await db.query(`SELECT phone, name, major, consent FROM (${BASE}) x WHERE phone = ANY(?::text[])`, [uniq]);
    const ok = rows.filter((r) => r.consent);
    const result = { requested: phones.length, eligible: ok.length, skippedNoConsent: rows.length - ok.length, sent: 0, failed: 0, errors: [] };
    for (const r of ok) {
      try {
        await zalo.sendTemplate(r.phone, tpl, templateData(cfg('ZALO_ZNS_CAMPAIGN_DATA', ''), { name: r.name || 'bạn', major: r.major || '', hotline: cfg('HOTLINE', '') }), { purpose: 'gửi hàng loạt' });
        result.sent += 1;
      } catch (err) {
        result.failed += 1;
        if (result.errors.length < 5) result.errors.push(err.message);
        logger.warn?.('[tiềm năng] gửi Zalo lỗi:', err.message);
      }
    }
    await auditRepository.insert(db, { actorId: actor.id, action: 'PROSPECT_CAMPAIGN', targetType: 'PROSPECT', ip, payload: { sent: result.sent, failed: result.failed, eligible: result.eligible } });
    return result;
  }

  return { list, exportRows, timeline, update, sendCampaign, STAGES, KIND_VI };
}

module.exports = { createProspectService, STAGES };
