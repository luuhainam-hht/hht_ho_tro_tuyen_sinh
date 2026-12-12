'use strict';
/**
 * Sao lưu toàn bộ dữ liệu ra một file JSON nén (gzip):
 *   - Quản trị hệ thống tải về ở tab "Sao lưu & lịch sử" (file .json.gz, mở/khôi phục bằng scripts/backup-restore.js);
 *   - hằng đêm (job BACKUP_DATA) gửi file vào nhóm Telegram cảnh báo, đã MÃ HÓA bằng SECRET_ENCRYPTION_KEY
 *     (.json.gz.enc) vì nhóm Telegram không phải nơi giữ dữ liệu cá nhân thí sinh ở dạng đọc được.
 * Bỏ qua bảng tạm (phiên đăng nhập, mã OTP, hàng đợi việc, bộ đệm câu trả lời) – không cần để khôi phục.
 * Lịch sử lần sao lưu lưu ở notify_state.backup_last.
 */
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const SKIP_TABLES = new Set(['staff_sessions', 'otp_requests', 'jobs', 'answer_cache', 'login_challenges', 'telegram_link_codes', 'trusted_devices']);
const TELEGRAM_MAX_BYTES = 48 * 1024 * 1024; // giới hạn gửi file của bot Telegram là 50 MB
const WARN_BYTES = 35 * 1024 * 1024;           // báo trước khi bản đầy đủ gần chạm giới hạn
/** Bảng chứa ảnh (dữ liệu nhị phân): bỏ ra ở bản "không kèm ảnh"; khôi phục bản đó giữ nguyên ảnh đang có. */
const MEDIA_TABLES = new Set(['media_files', 'contact_card_photos']);
const MAGIC = Buffer.from('HHTBK1');

/** Mã hóa AES-256-GCM: MAGIC | iv(12) | tag(16) | dữ liệu. Khóa = sha256("hht-ts:backup:" + secret). */
function encryptBackup(buf, secret) {
  const key = crypto.createHash('sha256').update(`hht-ts:backup:${secret}`).digest();
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), data]);
}
function decryptBackup(buf, secret) {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('Không phải file sao lưu mã hóa của HHT');
  const key = crypto.createHash('sha256').update(`hht-ts:backup:${secret}`).digest();
  const o = MAGIC.length;
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(o, o + 12));
  d.setAuthTag(buf.subarray(o + 12, o + 28));
  return Buffer.concat([d.update(buf.subarray(o + 28)), d.final()]);
}

function createBackupService({ db, env, configService, logger = console, fetchImpl = globalThis.fetch }) {
  async function tableNames() {
    const { rows } = await db.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`,
    );
    return rows.map((r) => r.table_name).filter((t) => !SKIP_TABLES.has(t));
  }

  /** Dựng bản sao lưu: { buffer (json.gz), tables: {tên: số dòng}, bytes }. */
  async function build({ withMedia = true } = {}) {
    const names = (await tableNames()).filter((t) => withMedia || !MEDIA_TABLES.has(t));
    const tables = {};
    const counts = {};
    // Một giao dịch REPEATABLE READ: mọi bảng cùng một thời điểm (không lệch giữa lịch hẹn và lịch sử lịch hẹn…).
    await db.withTransaction(async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      for (const t of names) {
        // Cột vector/bytea chuyển về chữ qua to_jsonb -> khôi phục lại bằng jsonb_populate_record.
        const { rows } = await c.query(`SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) AS rows FROM "${t.replace(/"/g, '')}" x`);
        tables[t] = rows[0].rows;
        counts[t] = rows[0].rows.length;
      }
    });
    const { rows: mig } = await db.query('SELECT id FROM schema_migrations ORDER BY applied_at DESC, id DESC LIMIT 1').catch(() => ({ rows: [{}] }));
    const doc = { format: 'hht-backup', version: 1, createdAt: new Date().toISOString(), migration: mig[0]?.id || null, withMedia, tables };
    const buffer = zlib.gzipSync(Buffer.from(JSON.stringify(doc), 'utf8'), { level: 9 });
    return { buffer, counts, bytes: buffer.length, createdAt: doc.createdAt, withMedia };
  }

  const fileName = (at = new Date(), withMedia = true) => `hht-sao-luu-${new Date(at).toISOString().slice(0, 16).replace(/[:T]/g, '-')}${withMedia ? '' : '-khong-anh'}.json.gz`;

  async function remember(info) {
    await db.query(`INSERT INTO notify_state (key, value, updated_at) VALUES ('backup_last', ?, now())
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(info)]);
  }
  async function lastInfo() {
    const { rows } = await db.query("SELECT value FROM notify_state WHERE key = 'backup_last'");
    try { return rows[0] ? JSON.parse(rows[0].value) : null; } catch { return null; }
  }

  const chats = () => String(env.ALERT_TELEGRAM_CHAT_ID || '').split(/[,;\s]+/).filter(Boolean);
  const telegramReady = () => Boolean(env.ALERT_TELEGRAM_BOT_TOKEN && chats().length && (env.SECRET_ENCRYPTION_KEY || env.VISITOR_HASH_SECRET));

  /** Gửi file vào nhóm Telegram (multipart sendDocument). */
  async function sendTelegram(buf, name, caption) {
    for (const chatId of chats().slice(0, 3)) {
      const form = new FormData();
      form.append('chat_id', chatId);
      form.append('caption', caption.slice(0, 1000));
      form.append('document', new Blob([buf], { type: 'application/octet-stream' }), name);
      const r = await fetchImpl(`https://api.telegram.org/bot${env.ALERT_TELEGRAM_BOT_TOKEN}/sendDocument`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
      let j = {};
      try { j = await r.json(); } catch { /* không phải JSON */ }
      if (!r.ok || !j.ok) throw new Error(`Telegram sendDocument: ${j.description || r.status}`);
    }
  }

  /** Sao lưu hằng đêm: dựng, mã hóa, gửi Telegram (nếu bật & đủ cấu hình). Luôn ghi kết quả. */
  async function nightly({ force = false } = {}) {
    const enabled = configService.getOr('BACKUP_TELEGRAM_ENABLED', true) === true;
    let b = await build();
    const fullBytes = b.bytes;
    const notes = [];
    // Bản đầy đủ quá giới hạn Telegram -> gửi bản không kèm ảnh (ảnh ít thay đổi; tải bản đầy đủ ở trang quản trị).
    if (b.bytes > TELEGRAM_MAX_BYTES - 1024 * 1024) {
      b = await build({ withMedia: false });
      notes.push(`Bản đầy đủ ${Math.round(fullBytes / 1048576)} MB vượt giới hạn Telegram nên chỉ gửi bản không kèm ảnh – tải bản đầy đủ ở trang quản trị`);
    } else if (fullBytes > WARN_BYTES) notes.push(`Bản sao lưu đã ${Math.round(fullBytes / 1048576)} MB, gần giới hạn 50 MB của Telegram`);
    const info = { at: b.createdAt, bytes: b.bytes, fullBytes, withMedia: b.withMedia, rows: Object.values(b.counts).reduce((a, x) => a + x, 0), tables: Object.keys(b.counts).length, sent: false, error: null, warning: notes.join('. ') || null };
    if ((enabled || force) && telegramReady()) {
      try {
        const enc = encryptBackup(b.buffer, env.SECRET_ENCRYPTION_KEY || env.VISITOR_HASH_SECRET);
        if (enc.length > TELEGRAM_MAX_BYTES) throw new Error(`File ${Math.round(enc.length / 1048576)} MB vượt giới hạn Telegram (50 MB) – hãy tải về ở trang quản trị`);
        await sendTelegram(enc, `${fileName(b.createdAt, b.withMedia)}.enc`,
          `💾 Sao lưu HHT Tuyển sinh ${new Date(b.createdAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}${b.withMedia ? '' : ' (không kèm ảnh)'}\n${info.tables} bảng · ${info.rows} dòng · ${Math.ceil(b.bytes / 1024)} KB${info.warning ? `\n⚠️ ${info.warning}` : ''}\nFile đã mã hóa: giải mã bằng "node scripts/backup-restore.js decrypt <file>" trên máy có .env.`);
        info.sent = true;
      } catch (err) {
        info.error = err.message;
        logger.warn('[backup] gửi Telegram lỗi:', err.message);
      }
    } else if (enabled || force) info.error = 'Chưa cấu hình bot Telegram (ALERT_TELEGRAM_BOT_TOKEN, ALERT_TELEGRAM_CHAT_ID)';
    await remember(info);
    if (force && info.error) throw Object.assign(new Error(info.error), { status: 502 });
    return info;
  }

  return { build, nightly, lastInfo, remember, fileName, telegramReady, tableNames };
}

module.exports = { createBackupService, encryptBackup, decryptBackup, SKIP_TABLES, MEDIA_TABLES };
