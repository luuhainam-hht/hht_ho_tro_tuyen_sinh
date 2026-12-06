#!/usr/bin/env node
'use strict';
/**
 * Kiểm tra trang tuyển sinh từ BÊN NGOÀI máy chủ (bắt được cả lúc máy chủ tắt hẳn – điều tự giám sát không làm được).
 *
 *   node scripts/uptime-check.js https://tuyensinh.hht.edu.vn
 *   node scripts/uptime-check.js https://tuyensinh.hht.edu.vn --alert   # lỗi thì gửi cảnh báo qua ALERT_* trong .env
 *
 * Mã thoát: 0 = bình thường, 1 = cảnh báo (AI/việc nền lỗi), 2 = sự cố (không vào được trang / CSDL hỏng).
 * Đặt vào Task Scheduler của Windows (5 phút/lần) trên một máy khác máy chủ, hoặc dùng UptimeRobot
 * trỏ tới <địa chỉ>/api/health/deep – xem docs/GIAM-SAT-HE-THONG.md.
 */
require('dotenv').config({ quiet: true });

const TIMEOUT_MS = 15_000;

async function probe(base) {
  const url = `${base.replace(/\/$/, '')}/api/health/deep`;
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': 'hht-uptime-check' } });
    const ms = Date.now() - started;
    let body = {};
    try { body = await res.json(); } catch { /* không phải JSON: coi như sự cố */ }
    if (!res.ok || !body.status) return { level: 2, ms, message: `Máy chủ trả mã ${res.status}${body.problems?.length ? `: ${body.problems.join('; ')}` : ''}` };
    if (body.status === 'down') return { level: 2, ms, message: body.problems.join('; ') };
    if (body.status === 'warn') return { level: 1, ms, message: body.problems.join('; ') };
    return { level: 0, ms, message: `Bình thường (CSDL ${body.dbLatencyMs} ms, phản hồi ${ms} ms)` };
  } catch (err) {
    return { level: 2, ms: Date.now() - started, message: err.name === 'TimeoutError' ? `Không phản hồi sau ${TIMEOUT_MS / 1000} giây` : `Không kết nối được: ${err.cause?.code || err.message}` };
  }
}

async function alert(text) {
  const tasks = [];
  if (process.env.ALERT_WEBHOOK_URL) {
    tasks.push(fetch(process.env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text.slice(0, 1900) }) }));
  }
  if (process.env.ALERT_TELEGRAM_BOT_TOKEN && process.env.ALERT_TELEGRAM_CHAT_ID) {
    tasks.push(fetch(`https://api.telegram.org/bot${process.env.ALERT_TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: process.env.ALERT_TELEGRAM_CHAT_ID, text }) }));
  }
  if (!tasks.length) console.warn('Chưa cấu hình ALERT_WEBHOOK_URL hoặc ALERT_TELEGRAM_* – không gửi được cảnh báo.');
  await Promise.allSettled(tasks);
}

async function main() {
  const args = process.argv.slice(2);
  const base = args.find((a) => !a.startsWith('--')) || process.env.PUBLIC_BASE_URL;
  if (!base) { console.error('Cách dùng: node scripts/uptime-check.js <địa chỉ trang> [--alert]'); process.exit(2); }
  const r = await probe(base);
  const label = ['OK', 'CẢNH BÁO', 'SỰ CỐ'][r.level];
  console.log(`[${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}] ${label} ${base} – ${r.message}`);
  if (r.level > 0 && args.includes('--alert')) await alert(`${r.level === 2 ? '🔴 SỰ CỐ' : '🟡 CẢNH BÁO'} – ${base}\n${r.message}`);
  process.exit(r.level);
}

if (require.main === module) main();
module.exports = { probe };
