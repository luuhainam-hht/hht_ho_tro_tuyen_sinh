'use strict';
/**
 * Đăng ký xét tuyển trực tuyến (bản đơn giản): chỉ họ tên, SĐT (xác thực OTP như đặt lịch), email, địa chỉ
 * và 1–3 nguyện vọng (ngành + hệ). KHÔNG nhận ảnh, CCCD hay giấy tờ: hồ sơ gốc thí sinh mang tới Trường khi đặt lịch.
 *
 * Luồng: thí sinh gửi -> online_registrations (NEW) -> cán bộ gọi xác nhận (CONTACTED) -> CONFIRMED / CANCELLED.
 * Một SĐT đang có đăng ký chưa xử lý xong trong 30 ngày: gửi lại thì CẬP NHẬT bản cũ (không tạo trùng).
 */
const crypto = require('node:crypto');
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const requestContext = require('../utils/requestContext');
const { templateData } = require('../utils/templateData');

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const STATUSES = Object.freeze({ NEW: 'Mới gửi', CONTACTED: 'Đã liên hệ', CONFIRMED: 'Đã xác nhận', CANCELLED: 'Đã hủy' });
const MAX_WISHES = 3;
const REOPEN_DAYS = 30;
const addHistory = (c, h) => c.query(
  'INSERT INTO registration_history (registration_id, from_status, to_status, actor_id, note, wishes) VALUES (?, ?, ?, ?, ?, ?::jsonb)',
  [h.id, h.from ?? null, h.to, h.actorId ?? null, h.note ?? null, h.wishes ? JSON.stringify(h.wishes) : null],
);

function genCode() {
  let s = '';
  for (let i = 0; i < 8; i += 1) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `DK-${s.slice(0, 4)}-${s.slice(4)}`;
}

function createRegistrationService({ db, configService, otpService = null, zalo = null, broadcast = () => {}, logger = console }) {
  /** Kiểm tra nguyện vọng với danh mục ngành/hệ đang tuyển; trả bản có tên để lưu (danh mục đổi sau vẫn đọc được). */
  async function normalizeWishes(raw) {
    const list = (Array.isArray(raw) ? raw : []).filter((w) => w && w.majorCode);
    if (!list.length) throw new HttpError(400, 'Vui lòng chọn ít nhất 1 nguyện vọng');
    if (list.length > MAX_WISHES) throw new HttpError(400, `Chọn tối đa ${MAX_WISHES} nguyện vọng`);
    const codes = list.map((w) => String(w.majorCode));
    if (new Set(codes).size !== codes.length) throw new HttpError(400, 'Mỗi ngành chỉ chọn một lần');
    const { rows: majors } = await db.query('SELECT code, name, levels FROM majors WHERE is_active AND code = ANY(?::text[])', [codes]);
    const { rows: levels } = await db.query('SELECT code, short_name FROM admission_levels WHERE is_active');
    const mBy = new Map(majors.map((m) => [m.code, m]));
    const lBy = new Map(levels.map((l) => [l.code, l]));
    return list.map((w, i) => {
      const m = mBy.get(String(w.majorCode));
      if (!m) throw new HttpError(400, `Nguyện vọng ${i + 1}: ngành không còn tuyển, vui lòng chọn lại`);
      const level = w.level ? String(w.level) : null;
      if (level && (!lBy.has(level) || !m.levels.includes(level))) throw new HttpError(400, `Nguyện vọng ${i + 1}: ngành ${m.name} không tuyển hệ này`);
      return { order: i + 1, majorCode: m.code, majorName: m.name, level, levelName: level ? lBy.get(level).short_name : null };
    });
  }

  const roundScore = (x) => (x === null || x === undefined ? null : Math.round(Number(x) * 100) / 100);

  async function submit({ fullName, phone, email = null, address = null, academicScore = null, wishes, consent = false, otpToken = null, visitorHash = null, ip = null }) {
    if (!fullName || !phone) throw new HttpError(400, `Vui lòng nhập ${[!fullName && 'họ tên', !phone && 'số điện thoại'].filter(Boolean).join(', ')}`);
    if (consent !== true) throw new HttpError(400, 'Bạn cần đồng ý để Nhà trường dùng thông tin liên hệ cho việc xét tuyển');
    const needOtp = Boolean(otpService?.required());
    if (needOtp && !otpToken) throw new HttpError(400, 'Vui lòng xác thực số điện thoại bằng mã OTP', 'OTP_REQUIRED');
    const items = await normalizeWishes(wishes);
    const ctx = requestContext.current(); // đọc trước giao dịch: lấy kết nối từ pool có thể mất ngữ cảnh yêu cầu

    const out = await db.withTransaction(async (c) => {
      let verified = false;
      if (needOtp) {
        verified = await otpService.consume(c, phone, otpToken);
        if (!verified) throw new HttpError(400, 'Mã xác thực số điện thoại không hợp lệ hoặc đã hết hạn, vui lòng xác thực lại', 'OTP_INVALID');
      }
      // Khóa theo SĐT: hai lần bấm gửi cùng lúc không tạo hai bản.
      await c.query('SELECT pg_advisory_xact_lock(hashtext(?))', [`reg:${phone}`]);
      const { rows: open } = await c.query(
        `SELECT id, code, status FROM online_registrations
          WHERE phone = ? AND status IN ('NEW', 'CONTACTED') AND created_at > now() - (? || ' days')::interval
          ORDER BY id DESC LIMIT 1 FOR UPDATE`, [phone, String(REOPEN_DAYS)],
      );
      if (open[0]) {
        await addHistory(c, { id: open[0].id, from: open[0].status, to: 'NEW', note: 'Thí sinh gửi lại đăng ký (cập nhật thông tin/nguyện vọng)', wishes: items });
        await c.query(
          `UPDATE online_registrations SET full_name = ?, email = ?, address = ?, academic_score = COALESCE(?, academic_score), wishes = ?::jsonb, phone_verified = phone_verified OR ?,
                  status = 'NEW', updated_at = now() WHERE id = ?`,
          [fullName, email, address, roundScore(academicScore), JSON.stringify(items), verified, open[0].id],
        );
        await auditRepository.insert(c, { actorId: null, action: 'REGISTRATION_UPDATED', targetType: 'REGISTRATION', targetId: open[0].code, ip, payload: { wishes: items.length } });
        return { code: open[0].code, updated: true, id: open[0].id };
      }
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await c.query('SAVEPOINT reg_code');
        try {
          const { rows } = await c.query(
            `INSERT INTO online_registrations (code, full_name, phone, phone_verified, email, address, academic_score, wishes, consent, visitor_hash, admission_year, source, landing_page)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, TRUE, ?, ?, ?, ?) RETURNING id, code`,
            [genCode(), fullName, phone, verified, email, address, roundScore(academicScore), JSON.stringify(items), visitorHash, configService.getOr('CURRENT_ADMISSION_YEAR', null), ctx.source, ctx.landingPage],
          );
          await c.query('RELEASE SAVEPOINT reg_code');
          await addHistory(c, { id: rows[0].id, to: 'NEW', note: 'Thí sinh gửi đăng ký', wishes: items });
          await auditRepository.insert(c, { actorId: null, action: 'REGISTRATION_CREATED', targetType: 'REGISTRATION', targetId: rows[0].code, ip, payload: { wishes: items.length } });
          return { code: rows[0].code, updated: false, id: rows[0].id };
        } catch (err) {
          if (err.code !== '23505') throw err; // lỗi khác: cả giao dịch hủy
          await c.query('ROLLBACK TO SAVEPOINT reg_code'); // trùng mã (rất hiếm): sinh mã khác
        }
      }
      throw new HttpError(503, 'Không tạo được mã đăng ký, vui lòng thử lại');
    });
    broadcast('REGISTRATION_CREATED', { code: out.code, updated: out.updated });
    return { code: out.code, updated: out.updated, wishes: items };
  }

  // ----- Cán bộ -----
  function where(f) {
    const conds = []; const args = [];
    if (f.status) { conds.push('r.status = ?'); args.push(f.status); }
    if (f.majorCode) { conds.push(`r.wishes @> ?::jsonb`); args.push(JSON.stringify([{ majorCode: f.majorCode }])); }
    if (f.from) { conds.push(`r.created_at >= (?::date)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh'`); args.push(f.from); }
    if (f.to) { conds.push(`r.created_at < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')`); args.push(f.to); }
    if (f.q) {
      conds.push(`(r.full_name ILIKE ? OR r.phone LIKE ? OR r.code ILIKE ? OR r.email ILIKE ?)`);
      const like = `%${String(f.q).replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      args.push(like, `%${String(f.q).replace(/\D/g, '') || '§'}%`, like, like);
    }
    return { sql: conds.length ? `WHERE ${conds.join(' AND ')}` : '', args };
  }

  async function adminList(f = {}, { limit = 50, offset = 0 } = {}) {
    const w = where(f);
    const { rows } = await db.query(
      `SELECT r.*, s.full_name AS handled_by_name FROM online_registrations r LEFT JOIN staff s ON s.id = r.handled_by
        ${w.sql} ORDER BY r.created_at DESC LIMIT ? OFFSET ?`, [...w.args, limit, offset],
    );
    const { rows: [{ n }] } = await db.query(`SELECT count(*)::int AS n FROM online_registrations r ${w.sql}`, w.args);
    const { rows: counts } = await db.query('SELECT status, count(*)::int AS n FROM online_registrations GROUP BY status');
    return { total: n, items: rows, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])) };
  }

  async function exportData(f, { actor, ip }) {
    const w = where(f);
    const { rows } = await db.query(
      `SELECT r.*, s.full_name AS handled_by_name FROM online_registrations r LEFT JOIN staff s ON s.id = r.handled_by
        ${w.sql} ORDER BY r.created_at DESC LIMIT 20000`, w.args,
    );
    await auditRepository.insert(db, { actorId: actor.id, action: 'REGISTRATION_EXPORT', targetType: 'REGISTRATION', ip, payload: { count: rows.length, filter: f } });
    return rows;
  }

  async function update(id, { status = undefined, note = undefined, actor, ip }) {
    if (status !== undefined && !STATUSES[status]) throw new HttpError(400, 'Trạng thái không hợp lệ');
    let prevStatus = null;
    const row = await db.withTransaction(async (c) => {
      const { rows } = await c.query('SELECT * FROM online_registrations WHERE id = ? FOR UPDATE', [id]);
      if (!rows[0]) throw new HttpError(404, 'Không tìm thấy đăng ký');
      const cur = rows[0];
      prevStatus = cur.status;
      const next = { status: status ?? cur.status, note: note ?? cur.staff_note };
      const { rows: up } = await c.query(
        `UPDATE online_registrations SET status = ?, staff_note = ?, handled_by = ?, handled_at = now(), updated_at = now() WHERE id = ? RETURNING *`,
        [next.status, next.note, actor.id, id],
      );
      if (next.status !== cur.status || (note !== undefined && note !== cur.staff_note)) {
        await addHistory(c, { id: cur.id, from: cur.status, to: next.status, actorId: actor.id, note: note !== undefined && note !== cur.staff_note ? next.note : null });
      }
      await auditRepository.insert(c, {
        actorId: actor.id, action: 'REGISTRATION_UPDATE', targetType: 'REGISTRATION', targetId: cur.code, ip,
        payload: { from: cur.status, to: next.status, noteChanged: note !== undefined && note !== cur.staff_note },
      });
      return up[0];
    });
    broadcast('REGISTRATION_UPDATED', { id: Number(id), status: row.status });
    if (status !== undefined && row.status !== prevStatus) row.notified = await notifyStatus(row);
    return row;
  }

  /**
   * Báo thí sinh qua Zalo khi trạng thái đổi sang Đã liên hệ / Đã xác nhận / Đã hủy (chỉ khi đã cấu hình mẫu tin
   * ZALO_ZNS_STATUS_TEMPLATE_ID và thí sinh đã đồng ý). Lỗi gửi không làm hỏng việc cập nhật – đã ghi vào nhật ký tin.
   */
  async function notifyStatus(row) {
    const tpl = configService.getOr('ZALO_ZNS_STATUS_TEMPLATE_ID', '');
    if (!tpl || !zalo || !row.consent || !row.phone || row.status === 'NEW') return false;
    try {
      const data = templateData(configService.getOr('ZALO_ZNS_STATUS_DATA', ''), {
        name: row.full_name, code: row.code, status: STATUSES[row.status], hotline: configService.getOr('CONTACT_HOTLINE', ''),
      });
      await zalo.sendTemplate(row.phone, tpl, data, { purpose: 'trạng thái đăng ký' });
      return true;
    } catch (err) {
      logger.warn?.(`[đăng ký] báo trạng thái ${row.code} qua Zalo lỗi: ${err.message}`);
      return false;
    }
  }

  /**
   * Thí sinh tự tra cứu bằng mã đăng ký + số điện thoại đã đăng ký (sai một trong hai -> cùng một thông báo,
   * không để lộ mã nào có tồn tại). Trả trạng thái, nguyện vọng, các mốc xử lý – không trả ghi chú nội bộ.
   */
  async function lookup(code, phone) {
    const c = String(code || '').trim().toUpperCase();
    if (!c || !phone) throw new HttpError(400, 'Vui lòng nhập mã đăng ký và số điện thoại');
    const { rows } = await db.query('SELECT * FROM online_registrations WHERE code = ? AND phone = ?', [c, phone]);
    const r = rows[0];
    if (!r) throw new HttpError(404, 'Không tìm thấy đăng ký với mã và số điện thoại này. Kiểm tra lại mã (dạng DK-XXXX-XXXX) và số đã dùng khi đăng ký.');
    const { rows: hist } = await db.query(
      `SELECT to_status, created_at FROM registration_history WHERE registration_id = ? AND (from_status IS DISTINCT FROM to_status) ORDER BY created_at, id`, [r.id],
    );
    const masked = r.full_name ? r.full_name.split(/\s+/).map((w, i, a) => (i === a.length - 1 ? w : `${w[0]}.`)).join(' ') : '';
    return {
      code: r.code, status: r.status, statusLabel: STATUSES[r.status], name: masked, createdAt: r.created_at, updatedAt: r.updated_at,
      wishes: r.wishes, timeline: hist.map((h) => ({ status: h.to_status, label: STATUSES[h.to_status] || h.to_status, at: h.created_at })),
    };
  }

  /** Dòng thời gian xử lý một đăng ký (gửi, gửi lại, đổi trạng thái, ghi chú). */
  async function history(id) {
    const { rows } = await db.query(
      `SELECT h.from_status, h.to_status, h.note, h.wishes, h.created_at, s.full_name AS actor_name
         FROM registration_history h LEFT JOIN staff s ON s.id = h.actor_id WHERE h.registration_id = ? ORDER BY h.created_at, h.id`, [id],
    );
    return rows;
  }

  return { submit, adminList, exportData, update, history, lookup, notifyStatus, normalizeWishes, STATUSES };
}

module.exports = { createRegistrationService, STATUSES, genCode };
