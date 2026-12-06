#!/usr/bin/env node
'use strict';
/**
 * Đặt lại mật khẩu (hoặc tạo) tài khoản quản trị khi quên – chạy trên máy chủ (cần quyền vào CSDL):
 *   node scripts/reset-admin-password.js <username>
 *   node scripts/reset-admin-password.js <username> --reset-2fa   # mất điện thoại + mã dự phòng: gỡ luôn xác thực 2 lớp
 */
const bcrypt = require('bcryptjs');
const { getDb } = require('../src/config/db');
const { temporaryPassword } = require('../src/services/staffService');

(async () => {
  const username = (process.argv.slice(2).find((a) => !a.startsWith('--')) || 'admin').toLowerCase();
  const reset2fa = process.argv.includes('--reset-2fa');
  const db = getDb();
  const password = temporaryPassword();
  const hash = await bcrypt.hash(password, 12);
  const { rows } = await db.query(
    `INSERT INTO staff (username, password_hash, full_name, role, must_change_password)
     VALUES (?, ?, 'Quản trị hệ thống', 'SUPER_ADMIN', TRUE)
     ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, must_change_password = TRUE,
       failed_login_attempts = 0, locked_until = NULL, is_active = TRUE
     RETURNING id`, [username, hash],
  );
  await db.query('DELETE FROM staff_sessions WHERE staff_id = ?', [rows[0].id]);
  if (reset2fa) {
    await db.query("UPDATE staff SET totp_secret = NULL, totp_pending_secret = NULL, totp_enabled = FALSE, totp_recovery_hashes = '{}', totp_last_step = NULL WHERE id = ?", [rows[0].id]);
  }
  await db.query("INSERT INTO audit_logs (actor_id, action, target_type, target_id, payload) VALUES (NULL, 'STAFF_RESET_PASSWORD', 'STAFF', ?, ?::jsonb)",
    [String(rows[0].id), JSON.stringify({ username, via: 'CLI', reset2fa })]).catch(() => {});
  console.log(`Tài khoản: ${username}\nMật khẩu tạm: ${password}\n(Bắt buộc đổi khi đăng nhập${reset2fa ? '; đã gỡ xác thực 2 lớp – cài lại sau khi đăng nhập' : ''})`);
  await db.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
