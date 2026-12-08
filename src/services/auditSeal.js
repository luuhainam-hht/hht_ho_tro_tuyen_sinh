'use strict';
/**
 * Niêm phong nhật ký thao tác bằng chuỗi băm (giống sổ cái): mỗi dòng mang
 *   hash = SHA-256(hash dòng trước + nội dung dòng này)
 * nên sửa / xóa / chèn bất kỳ dòng nào ở giữa đều làm đứt chuỗi từ dòng đó trở đi.
 *
 * Ba lớp:
 *  1. CSDL chặn UPDATE/DELETE/TRUNCATE bảng audit_logs (trigger, migration 2026-12-08-audit-seal) –
 *     kể cả lỗi lập trình hay ai đó dùng tài khoản ứng dụng.
 *  2. Chuỗi băm (tệp này): người có quyền cao nhất CSDL tắt trigger để sửa vẫn bị phát hiện khi kiểm tra.
 *  3. Mốc niêm phong (số thứ tự + 12 ký tự đầu của hash dòng cuối) gửi Telegram mỗi báo cáo định kỳ:
 *     muốn xóa dấu vết phải tính lại cả chuỗi, nhưng mốc cũ đã nằm ở Telegram – không sửa được.
 *
 * Ghi nhật ký không bị chậm: dòng mới được ghi bình thường (hash rỗng), bộ niêm phong chạy sau
 * (ngay khi có nhật ký mới + mỗi phút) và nối dòng vào chuỗi theo thứ tự chain_seq.
 */
const crypto = require('node:crypto');

const GENESIS = '0'.repeat(64);
const SEAL_LOCK = 'hht-audit-seal';
const BATCH = 500;

const ROW_COLS = `id, chain_seq, actor_ref, action, target_type, target_id, reason, payload, ip,
  (extract(epoch FROM created_at) * 1000000)::bigint::text AS ts, prev_hash, hash`;

/** Nội dung được băm: mọi trường có ý nghĩa của dòng (actor_ref là bản sao bất biến của actor_id). */
function canonical(r, seq) {
  return JSON.stringify([String(seq), String(r.id), r.actor_ref === null ? null : String(r.actor_ref), r.action, r.target_type,
    r.target_id, r.reason, r.payload ?? {}, r.ip, r.ts]);
}
const digest = (prev, r, seq) => crypto.createHash('sha256').update(`${prev}\n${canonical(r, seq)}`).digest('hex');

function createAuditSeal({ db, logger = console }) {
  /** Nối các dòng chưa niêm phong vào chuỗi. Trả số dòng đã niêm phong (0 nếu bản khác đang làm). */
  async function seal() {
    let total = 0;
    for (;;) {
      const n = await db.withTransaction(async (c) => {
        const { rows: lk } = await c.query('SELECT pg_try_advisory_xact_lock(hashtext(?)) AS ok', [SEAL_LOCK]);
        if (!lk[0].ok) return -1;
        const { rows: last } = await c.query('SELECT chain_seq, hash FROM audit_logs WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1');
        let seq = last.length ? Number(last[0].chain_seq) : 0;
        let prev = last.length ? last[0].hash : GENESIS;
        const { rows } = await c.query(`SELECT ${ROW_COLS} FROM audit_logs WHERE hash IS NULL ORDER BY id LIMIT ?`, [BATCH]);
        for (const r of rows) {
          seq += 1;
          const h = digest(prev, r, seq);
          await c.query('UPDATE audit_logs SET chain_seq = ?, prev_hash = ?, hash = ? WHERE id = ?', [seq, prev, h, r.id]);
          prev = h;
        }
        return rows.length;
      });
      if (n <= 0) break;
      total += n;
      if (n < BATCH) break;
    }
    return total;
  }

  /** Mốc hiện tại: số thứ tự + hash dòng cuối (gửi Telegram làm bằng chứng bên ngoài). */
  async function anchor() {
    const { rows } = await db.query('SELECT chain_seq, hash, created_at FROM audit_logs WHERE chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1');
    return rows.length ? { seq: Number(rows[0].chain_seq), hash: rows[0].hash, at: rows[0].created_at } : { seq: 0, hash: GENESIS, at: null };
  }

  /**
   * Kiểm tra toàn bộ chuỗi. expect (tùy chọn): mốc đã công bố {seq, hash} – nhận cả 12 ký tự đầu như trong tin Telegram –
   * để phát hiện việc xóa các dòng CUỐI chuỗi (đứt đuôi không làm hỏng phần còn lại).
   */
  async function verify({ expect = null, maxProblems = 5 } = {}) {
    const problems = [];
    const add = (p) => { if (problems.length < maxProblems) problems.push(p); };
    let prev = GENESIS;
    let expectedSeq = 1;
    let checked = 0;
    let anchorFound = !expect || !expect.seq;
    for (;;) {
      const { rows } = await db.query(
        `SELECT ${ROW_COLS} FROM audit_logs WHERE chain_seq >= ? ORDER BY chain_seq LIMIT 2000`, [expectedSeq],
      );
      if (!rows.length) break;
      for (const r of rows) {
        const seq = Number(r.chain_seq);
        if (seq !== expectedSeq) add({ seq: expectedSeq, id: null, reason: `mất ${seq - expectedSeq} dòng nhật ký (số ${expectedSeq}${seq - expectedSeq > 1 ? `–${seq - 1}` : ''})` });
        if (r.prev_hash !== prev) add({ seq, id: r.id, reason: 'liên kết với dòng trước không khớp (có dòng bị xóa/chèn)' });
        const h = digest(r.prev_hash, r, seq);
        if (h !== r.hash) add({ seq, id: r.id, reason: 'nội dung dòng đã bị sửa sau khi niêm phong' });
        if (expect?.seq && seq === Number(expect.seq)) {
          anchorFound = true;
          if (!r.hash.startsWith(String(expect.hash).toLowerCase())) add({ seq, id: r.id, reason: 'không khớp mốc niêm phong đã gửi Telegram (chuỗi bị tính lại)' });
        }
        prev = r.hash;
        expectedSeq = seq + 1;
        checked += 1;
      }
    }
    if (!anchorFound) add({ seq: Number(expect.seq), id: null, reason: `không còn dòng số ${expect.seq} đã công bố trên Telegram (bị xóa phần cuối)` });
    const { rows: un } = await db.query(
      "SELECT COUNT(*)::int AS n FROM audit_logs WHERE hash IS NULL AND created_at < now() - interval '10 minutes'",
    );
    if (un[0].n) add({ seq: null, id: null, reason: `${un[0].n} dòng quá 10 phút chưa được niêm phong` });
    const last = await anchor();
    return { ok: problems.length === 0, checked, unsealedOld: un[0].n, lastSeq: last.seq, lastHash: last.hash, problems };
  }

  /** Niêm phong ngay sau khi có nhật ký mới (gom 1,5 giây); lỗi chỉ ghi log, lượt định kỳ làm lại. */
  function listen(events) {
    let timer = null;
    events.on('insert', () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        seal().catch((err) => logger.warn?.('[audit-seal] niêm phong lỗi:', err.message));
      }, 1500);
      timer.unref?.();
    });
  }

  return { seal, verify, anchor, listen };
}

module.exports = { createAuditSeal, GENESIS };
