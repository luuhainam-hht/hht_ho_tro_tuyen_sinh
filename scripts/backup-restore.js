#!/usr/bin/env node
'use strict';
/**
 * Làm việc với file sao lưu của trang quản trị / Telegram (định dạng hht-backup JSON nén).
 *
 *   node scripts/backup-restore.js decrypt <file.json.gz.enc> [ra.json.gz]   giải mã file nhận qua Telegram (cần .env có SECRET_ENCRYPTION_KEY)
 *   node scripts/backup-restore.js info <file.json.gz>                        xem thời điểm sao lưu, số dòng từng bảng
 *   node scripts/backup-restore.js restore <file.json.gz> --yes               GHI ĐÈ CSDL trong DATABASE_URL bằng bản sao lưu
 *
 * Khôi phục: tạo/cập nhật bảng (runMigrations), rồi trong MỘT giao dịch: xóa dữ liệu các bảng có trong file và nạp lại
 * (tạm tắt kiểm tra khóa ngoại bằng session_replication_role = replica – cần quyền chủ CSDL), cuối cùng chỉnh lại bộ đếm id.
 * Lỗi giữa chừng -> hủy toàn bộ, CSDL giữ nguyên như trước.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const { decryptBackup } = require('../src/services/backupService');

const [cmd, file, out] = process.argv.slice(2);
const YES = process.argv.includes('--yes');

function readDoc(f) {
  const doc = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
  if (doc.format !== 'hht-backup') throw new Error('Không phải file sao lưu của HHT Tuyển sinh');
  return doc;
}

async function main() {
  if (!cmd || !file) {
    console.log('Cách dùng: decrypt <file.enc> [ra.json.gz] | info <file.json.gz> | restore <file.json.gz> --yes');
    process.exit(1);
  }
  if (cmd === 'decrypt') {
    const secret = process.env.SECRET_ENCRYPTION_KEY || process.env.VISITOR_HASH_SECRET;
    if (!secret) throw new Error('Thiếu SECRET_ENCRYPTION_KEY trong .env (phải đúng khóa của máy chủ đã gửi bản sao lưu)');
    const dest = out || file.replace(/\.enc$/, '');
    fs.writeFileSync(dest, decryptBackup(fs.readFileSync(file), secret));
    console.log(`Đã giải mã: ${dest}`);
    return;
  }
  const doc = readDoc(file);
  if (cmd === 'info') {
    console.log(`Sao lưu lúc ${doc.createdAt}${doc.withMedia === false ? ' – KHÔNG kèm ảnh' : ''} (bản cập nhật CSDL: ${doc.migration || '?'})`);
    for (const [t, rows] of Object.entries(doc.tables)) console.log(`  ${t.padEnd(28)} ${rows.length}`);
    return;
  }
  if (cmd !== 'restore') throw new Error(`Lệnh không hợp lệ: ${cmd}`);
  if (!YES) throw new Error('Khôi phục sẽ GHI ĐÈ toàn bộ dữ liệu. Thêm --yes nếu chắc chắn.');
  const { getDb } = require('../src/config/db');
  const { runMigrations } = require('../src/migrations/runMigrations');
  const db = getDb();
  await runMigrations(db, { seed: false });
  const { rows: existing } = await db.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`);
  const have = new Set(existing.map((r) => r.table_name));
  const names = Object.keys(doc.tables).filter((t) => have.has(t) && t !== 'schema_migrations');
  await db.withTransaction(async (c) => {
    await c.query('SET LOCAL session_replication_role = replica');
    if (doc.withMedia === false) {
      // Bản không kèm ảnh: xóa từng bảng (khóa ngoại tạm tắt) thay vì TRUNCATE CASCADE, để bảng ảnh không bị xóa theo.
      for (const t of names) await c.query(`DELETE FROM "${t}"`);
    } else {
      await c.query(`TRUNCATE ${names.map((t) => `"${t}"`).join(', ')} CASCADE`);
    }
    for (const t of names) {
      const rows = doc.tables[t];
      // Bỏ cột tự sinh (GENERATED, vd. cột tìm kiếm tsv): CSDL tự tính lại.
      const { rows: colRows } = await c.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND is_generated = 'NEVER' ORDER BY ordinal_position`, [t],
      );
      const cols = colRows.map((x) => `"${x.column_name}"`).join(', ');
      for (let i = 0; i < rows.length; i += 500) {
        await c.query(`INSERT INTO "${t}" (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::"${t}", ?::jsonb)`, [JSON.stringify(rows.slice(i, i + 500))]);
      }
      console.log(`  ${t}: ${rows.length}`);
    }
    // Bộ đếm id (BIGSERIAL) tiếp tục sau id lớn nhất đã nạp.
    const { rows: seqs } = await c.query(
      `SELECT table_name, column_name, pg_get_serial_sequence(quote_ident(table_name), column_name) AS seq
         FROM information_schema.columns WHERE table_schema = current_schema() AND column_default LIKE 'nextval(%'`,
    );
    for (const s of seqs) {
      if (!s.seq || !names.includes(s.table_name)) continue;
      await c.query(`SELECT setval(?, GREATEST(coalesce((SELECT max("${s.column_name}") FROM "${s.table_name}"), 0), 1))`, [s.seq]);
    }
  });
  console.log(`Đã khôi phục ${names.length} bảng từ bản sao lưu ${doc.createdAt}.`);
  await db.end?.();
}

main().catch((err) => { console.error(`Lỗi: ${err.message}`); process.exit(1); });
