'use strict';
const requestContext = require('../utils/requestContext');
/**
 * Tư vấn với cán bộ (trang Liên hệ › "Liên hệ với cán bộ"): thí sinh chọn hệ quan tâm + cô/thầy muốn được tư vấn
 * (hoặc để hệ thống chọn), để lại họ tên + SĐT -> yêu cầu tư vấn (handoff_requests, channel = CONTACT) giao cho cán bộ đó.
 *
 * Phòng Tuyển sinh cấu hình từng cán bộ (thẻ liên hệ): có nhận tư vấn không, tư vấn những hệ nào, tư vấn tối đa bao nhiêu
 * người cùng lúc (consult_capacity – số yêu cầu đang mở), có cho san sẻ bớt khi quá tải không (consult_share).
 *
 * San sẻ tải: khi cán bộ được chọn đã đủ số người, yêu cầu tự chuyển cho cán bộ CÙNG HỆ đang ít việc nhất (nếu bật
 * CONSULT_AUTO_BALANCE và cán bộ đó cho phép san sẻ). Phòng Tuyển sinh cũng bấm "San sẻ bớt" để chuyển phần vượt mức.
 * Mọi bước chọn cán bộ chạy trong transaction khóa các thẻ tư vấn -> hai thí sinh gửi cùng lúc không làm vượt mức.
 */
const { HttpError } = require('../utils/httpError');
const { maskPii } = require('./piiFilter');
const auditRepository = require('../repositories/auditRepository');
const { LEVELS, LEVEL_SHORT } = require('../constants/catalog');

const OPEN = "('NEW', 'ASSIGNED')";
const ratio = (load, cap) => (cap > 0 ? load / cap : Infinity);
const canDo = (card, level) => !level || !card.consult_levels?.length || card.consult_levels.includes(level);

/**
 * Hàm thuần chọn cán bộ (unit test được).
 * cards: [{id, consult_capacity, consult_share, consult_levels}], loads: Map id -> số yêu cầu đang mở.
 * Trả { card, reassigned, queued } – card null khi không có ai tư vấn hệ này (yêu cầu vào hàng chung của Phòng Tuyển sinh).
 */
function pickAdvisor(cards, loads, { cardId = null, level = null, autoBalance = true } = {}) {
  const load = (c) => loads.get(Number(c.id)) || 0;
  const eligible = cards.filter((c) => c.consult_capacity > 0 && canDo(c, level));
  const best = (list) => list.slice().sort((a, b) => ratio(load(a), a.consult_capacity) - ratio(load(b), b.consult_capacity) || load(a) - load(b) || Number(a.id) - Number(b.id))[0] || null;
  if (cardId) {
    const chosen = cards.find((c) => Number(c.id) === Number(cardId));
    if (!chosen) throw new HttpError(404, 'Cán bộ này hiện không nhận tư vấn – em chọn cán bộ khác hoặc để hệ thống chọn giúp');
    if (!canDo(chosen, level)) throw new HttpError(400, `Cán bộ ${chosen.full_name || ''} không tư vấn hệ ${LEVEL_SHORT[level] || level}. Em chọn cán bộ khác nhé.`.replace('  ', ' '));
    if (load(chosen) < chosen.consult_capacity) return { card: chosen, reassigned: false, queued: false };
    if (autoBalance && chosen.consult_share) {
      const alt = best(eligible.filter((c) => Number(c.id) !== Number(chosen.id) && load(c) < c.consult_capacity));
      if (alt) return { card: alt, reassigned: true, queued: false };
    }
    return { card: chosen, reassigned: false, queued: true };
  }
  const free = eligible.filter((c) => load(c) < c.consult_capacity);
  if (free.length) return { card: best(free), reassigned: false, queued: false };
  const any = best(eligible);
  return { card: any, reassigned: false, queued: Boolean(any) };
}

function createConsultService({ db, configService, broadcast = () => {} }) {
  const enabled = () => configService.getOr('CONSULT_ENABLED', true) !== false;
  const autoBalance = () => configService.getOr('CONSULT_AUTO_BALANCE', true) !== false;

  async function loadsMap(c) {
    const { rows } = await c.query(`SELECT contact_card_id AS id, COUNT(*)::int AS n FROM handoff_requests WHERE status IN ${OPEN} AND contact_card_id IS NOT NULL GROUP BY 1`);
    return new Map(rows.map((r) => [Number(r.id), r.n]));
  }
  const photoUrl = (r) => (r.photo_version ? `/api/handbook/contact-cards/${r.id}/photo?v=${new Date(r.photo_version).getTime()}` : null);

  /** Danh sách cán bộ nhận tư vấn cho trang Liên hệ (không lộ số yêu cầu, chỉ báo đang rảnh/đang đông). */
  async function advisors({ level = null } = {}) {
    const [{ rows }, loads] = await Promise.all([
      db.query('SELECT * FROM contact_cards WHERE is_visible AND consult_enabled AND consult_capacity > 0 ORDER BY order_no, id'),
      loadsMap(db),
    ]);
    return {
      enabled: enabled(),
      advisors: rows.filter((r) => canDo(r, level)).map((r) => ({
        id: Number(r.id), fullName: r.full_name, position: r.position, intro: r.intro || '', photoUrl: photoUrl(r),
        levels: r.consult_levels || [], levelNames: (r.consult_levels || []).map((l) => LEVEL_SHORT[l] || l),
        busy: (loads.get(Number(r.id)) || 0) >= r.consult_capacity,
      })),
    };
  }

  async function create(input, { ip = null } = {}) {
    const { source } = requestContext.current(); // đọc trước giao dịch
    if (!enabled()) throw new HttpError(403, 'Chức năng đăng ký tư vấn với cán bộ đang tạm tắt – em gọi hotline tuyển sinh nhé');
    const { cardId = null, level = null, majorCode = null, contactName, contactPhone, contactEmail = null, consent, channel = 'CONTACT' } = input;
    let { question } = input;
    if (consent !== true) throw new HttpError(400, 'Em cần đồng ý để Nhà trường dùng số điện thoại liên hệ tư vấn');
    if (!contactName || contactName.length < 2) throw new HttpError(400, 'Vui lòng nhập họ và tên');
    if (!contactPhone) throw new HttpError(400, 'Vui lòng nhập số điện thoại');
    if (level && !LEVELS[level]) throw new HttpError(400, 'Hệ đào tạo không hợp lệ');
    question = (question || '').trim() || `Cần tư vấn ${level ? `hệ ${LEVEL_SHORT[level] || level}` : 'tuyển sinh'}${majorCode ? ` – ngành ${majorCode}` : ''}`;
    const result = await db.withTransaction(async (c) => {
      // Chống gửi lặp: một số điện thoại tối đa 3 yêu cầu đang mở.
      const { rows: dup } = await c.query(`SELECT COUNT(*)::int AS n FROM handoff_requests WHERE contact_phone = ? AND status IN ${OPEN}`, [contactPhone]);
      if (dup[0].n >= 3) throw new HttpError(429, 'Số điện thoại này đã có yêu cầu tư vấn đang chờ – cán bộ sẽ sớm liên hệ lại em');
      let major = null;
      if (majorCode) {
        const { rows } = await c.query('SELECT code, name FROM majors WHERE code = ?', [majorCode]);
        major = rows[0] || null;
      }
      const { rows: cards } = await c.query('SELECT * FROM contact_cards WHERE is_visible AND consult_enabled ORDER BY id FOR UPDATE');
      const loads = await loadsMap(c);
      const pick = pickAdvisor(cards, loads, { cardId, level, autoBalance: autoBalance() });
      const card = pick.card;
      const requested = cardId ? cards.find((x) => Number(x.id) === Number(cardId)) : null;
      const note = pick.reassigned ? `Tự san sẻ: ${requested?.full_name || 'cán bộ được chọn'} đã đủ ${requested?.consult_capacity} người` : (pick.queued ? 'Cán bộ đang đủ số người – xếp hàng chờ' : null);
      const { rows } = await c.query(
        `INSERT INTO handoff_requests (question, contact_name, contact_phone, contact_email, consent, status, assigned_to, channel, contact_card_id, requested_card_id, level, major_code, assign_note, source)
         VALUES (?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        [question, contactName, contactPhone, contactEmail, card?.staff_id ? 'ASSIGNED' : 'NEW', card?.staff_id || null, channel,
          card?.id || null, requested?.id || null, level, major?.code || null, note, source],
      );
      await auditRepository.insert(c, {
        actorId: null, action: 'HANDOFF_CREATED', targetType: 'HANDOFF', targetId: rows[0].id, ip,
        payload: { question: maskPii(question).masked.slice(0, 300), channel, advisor: card?.full_name || null, level, reassigned: pick.reassigned, contact: 'SĐT' },
      });
      return { row: rows[0], card, pick, requested };
    });
    broadcast('HANDOFF_CREATED', { id: Number(result.row.id), question: maskPii(question).masked.slice(0, 200), channel, cardId: result.card ? Number(result.card.id) : null });
    const c = result.card;
    return {
      id: Number(result.row.id), status: result.row.status, reassigned: result.pick.reassigned, queued: result.pick.queued,
      requestedName: result.requested?.full_name || null,
      advisor: c ? { id: Number(c.id), fullName: c.full_name, position: c.position, photoUrl: photoUrl(c) } : null,
    };
  }

  // ---------------- Quản trị (Phòng Tuyển sinh) ----------------
  async function overview() {
    const [{ rows: cards }, loads, { rows: stats }] = await Promise.all([
      db.query(`SELECT cc.*, s.full_name AS staff_name, s.username AS staff_username FROM contact_cards cc LEFT JOIN staff s ON s.id = cc.staff_id ORDER BY cc.order_no, cc.id`),
      loadsMap(db),
      db.query(`SELECT contact_card_id AS id,
                       COUNT(*) FILTER (WHERE status IN ('ANSWERED', 'CLOSED') AND updated_at > now() - interval '30 days')::int AS done30,
                       COUNT(*) FILTER (WHERE status = 'NEW')::int AS waiting,
                       ROUND(AVG(EXTRACT(EPOCH FROM (answered_at - created_at)) / 3600) FILTER (WHERE answered_at IS NOT NULL AND answered_at > now() - interval '30 days')::numeric, 1)::float AS avg_hours
                  FROM handoff_requests WHERE contact_card_id IS NOT NULL GROUP BY 1`),
    ]);
    const st = new Map(stats.map((r) => [Number(r.id), r]));
    const { rows: pool } = await db.query(`SELECT COUNT(*)::int AS n FROM handoff_requests WHERE status IN ${OPEN} AND contact_card_id IS NULL`);
    return {
      config: { enabled: enabled(), autoBalance: autoBalance() },
      unassigned: pool[0].n,
      advisors: cards.map((r) => ({
        id: Number(r.id), fullName: r.full_name, position: r.position, isVisible: r.is_visible, photoUrl: photoUrl(r),
        staffId: r.staff_id ? Number(r.staff_id) : null, staffName: r.staff_name || null,
        consultEnabled: r.consult_enabled, consultLevels: r.consult_levels || [], consultCapacity: r.consult_capacity, consultShare: r.consult_share,
        load: loads.get(Number(r.id)) || 0, waiting: st.get(Number(r.id))?.waiting || 0, done30: st.get(Number(r.id))?.done30 || 0, avgHours: st.get(Number(r.id))?.avg_hours ?? null,
      })),
    };
  }

  async function updateSettings(id, body, { actor, ip }) {
    const f = {};
    const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
    if (has('consultEnabled')) f.consult_enabled = body.consultEnabled === true;
    if (has('consultShare')) f.consult_share = body.consultShare === true;
    if (has('consultCapacity')) {
      const n = Number(body.consultCapacity);
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new HttpError(400, 'Số người tư vấn tối đa là số nguyên 0–10000');
      f.consult_capacity = n;
    }
    if (has('consultLevels')) {
      if (!Array.isArray(body.consultLevels) || !body.consultLevels.every((l) => LEVELS[l])) throw new HttpError(400, 'Hệ tư vấn không hợp lệ');
      f.consult_levels = [...new Set(body.consultLevels)];
    }
    if (!Object.keys(f).length) throw new HttpError(400, 'Chưa có thay đổi');
    const row = await db.withTransaction(async (c) => {
      const { rows: cur } = await c.query('SELECT * FROM contact_cards WHERE id = ? FOR UPDATE', [id]);
      if (!cur[0]) throw new HttpError(404, 'Không tìm thấy cán bộ');
      const cols = Object.keys(f);
      const { rows } = await c.query(`UPDATE contact_cards SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ? RETURNING *`, [...cols.map((k) => f[k]), id]);
      const changes = Object.fromEntries(cols.map((k) => [k, { from: cur[0][k], to: rows[0][k] }]));
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONSULT_SETTINGS', targetType: 'CONTACT_CARD', targetId: id, payload: { name: rows[0].full_name, changes }, ip });
      return rows[0];
    });
    broadcast('CATALOG_UPDATED', { type: 'CONTACT_CARD', action: 'CONSULT', id: Number(id) });
    return { id: Number(row.id) };
  }

  /**
   * San sẻ bớt: chuyển yêu cầu đang mở vượt mức của cán bộ (cardId) – hoặc của mọi cán bộ quá tải (cardId null) –
   * sang cán bộ cùng hệ còn chỗ. Chuyển yêu cầu MỚI NHẤT chưa được trả lời trước (yêu cầu cũ giữ người đang theo dõi).
   */
  async function rebalance({ cardId = null } = {}, { actor, ip }) {
    const moved = [];
    await db.withTransaction(async (c) => {
      const { rows: cards } = await c.query('SELECT * FROM contact_cards WHERE consult_enabled ORDER BY id FOR UPDATE');
      const loads = await loadsMap(c);
      const load = (x) => loads.get(Number(x.id)) || 0;
      const sources = cards.filter((x) => (cardId ? Number(x.id) === Number(cardId) : x.consult_share) && load(x) > x.consult_capacity);
      for (const src of sources) {
        const excess = load(src) - src.consult_capacity;
        const { rows: reqs } = await c.query(
          `SELECT id, level FROM handoff_requests WHERE contact_card_id = ? AND status IN ${OPEN} AND answered_at IS NULL ORDER BY (status = 'NEW') DESC, created_at DESC LIMIT ?`, [src.id, excess],
        );
        for (const r of reqs) {
          const targets = cards.filter((t) => Number(t.id) !== Number(src.id) && t.consult_capacity > 0 && load(t) < t.consult_capacity && canDo(t, r.level));
          const t = targets.sort((a, b) => ratio(load(a), a.consult_capacity) - ratio(load(b), b.consult_capacity))[0];
          if (!t) continue;
          await c.query(
            'UPDATE handoff_requests SET contact_card_id = ?, assigned_to = ?, status = ?, assign_note = ? WHERE id = ?',
            [t.id, t.staff_id || null, t.staff_id ? 'ASSIGNED' : 'NEW', `San sẻ từ ${src.full_name} (quá ${src.consult_capacity} người)`, r.id],
          );
          loads.set(Number(src.id), load(src) - 1);
          loads.set(Number(t.id), load(t) + 1);
          moved.push({ id: Number(r.id), from: src.full_name, to: t.full_name });
        }
      }
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONSULT_REBALANCE', targetType: 'HANDOFF', targetId: cardId ? `card:${cardId}` : 'all', payload: { moved: moved.length, detail: moved.slice(0, 50) }, ip });
    });
    if (moved.length) broadcast('HANDOFF_UPDATED', { rebalance: moved.length });
    return { moved: moved.length, detail: moved };
  }

  /** Phòng Tuyển sinh giao tay một yêu cầu cho cán bộ (thẻ tư vấn). */
  async function assign(requestId, cardId, { actor, ip }) {
    await db.withTransaction(async (c) => {
      const { rows: h } = await c.query('SELECT * FROM handoff_requests WHERE id = ? FOR UPDATE', [requestId]);
      if (!h[0]) throw new HttpError(404, 'Không tìm thấy yêu cầu');
      if (!['NEW', 'ASSIGNED'].includes(h[0].status)) throw new HttpError(409, 'Yêu cầu đã được trả lời/đóng');
      const { rows: card } = await c.query('SELECT * FROM contact_cards WHERE id = ?', [cardId]);
      if (!card[0]) throw new HttpError(404, 'Không tìm thấy cán bộ');
      await c.query('UPDATE handoff_requests SET contact_card_id = ?, assigned_to = ?, status = ?, assign_note = ? WHERE id = ?',
        [cardId, card[0].staff_id || null, card[0].staff_id ? 'ASSIGNED' : 'NEW', `Phòng Tuyển sinh giao cho ${card[0].full_name}`, requestId]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'CONSULT_ASSIGN', targetType: 'HANDOFF', targetId: requestId, payload: { to: card[0].full_name }, ip });
    });
    broadcast('HANDOFF_UPDATED', { id: Number(requestId) });
    return { ok: true };
  }

  return { advisors, create, overview, updateSettings, rebalance, assign };
}

module.exports = { createConsultService, pickAdvisor };
