#!/usr/bin/env node
'use strict';
/**
 * Đồng bộ biến môi trường lên Render từ tệp .env.render trên máy (KHÔNG đưa lên GitHub).
 * Chạy tự động khi "hht-tuyen-sinh.bat push" (trước khi đẩy mã) hoặc tay:
 *
 *   node scripts/sync-render-env.js            # so sánh rồi cập nhật
 *   node scripts/sync-render-env.js --dry-run  # chỉ xem sẽ đổi gì
 *   node scripts/sync-render-env.js --deploy   # yêu cầu Render triển khai lại (khi chỉ đổi biến, không có mã mới)
 *   node scripts/sync-render-env.js --tao      # tạo .env.render từ mẫu docs/render-env-mau.txt rồi mở để điền
 *
 * Mã thoát: 0 = không đổi / bỏ qua, 10 = đã cập nhật biến, 1 = lỗi, 2 = thiếu cấu hình.
 *
 * Vì sao không để trong .env: .env là cấu hình MÁY BẠN (DATABASE_URL trỏ Docker/local, tắt chặn spam để thử…);
 * Render cần giá trị khác. .env.render chỉ chứa đúng những gì Render phải có.
 *
 * Cần 2 dòng trong .env.render (không gửi lên Render):
 *   RENDER_API_KEY=rnd_...        (Render › Account Settings › API Keys › Create API Key)
 *   RENDER_SERVICE_ID=srv-...     (trong địa chỉ trang dịch vụ: dashboard.render.com/web/srv-xxxx)
 *
 * An toàn:
 *  - Chỉ THÊM / SỬA biến có trong .env.render; không bao giờ xóa biến đang có trên Render.
 *  - In danh sách thay đổi với giá trị đã che; biến không đổi thì không gửi.
 *  - VISITOR_HASH_SECRET, SECRET_ENCRYPTION_KEY: đổi là MẤT khả năng giải mã khóa AI đã lưu -> bị chặn,
 *    chỉ đổi khi thêm --cho-phep-doi-khoa-ma-hoa.
 *  - DATABASE_URL trỏ localhost / 127.0.0.1 / Docker -> bị chặn (sẽ làm web thật mất CSDL).
 */
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', '.env.render');
const API = process.env.RENDER_API_BASE || 'https://api.render.com/v1'; // biến môi trường chỉ để kiểm thử
const META = new Set(['RENDER_API_KEY', 'RENDER_SERVICE_ID']);
const CRYPTO_KEYS = new Set(['VISITOR_HASH_SECRET', 'SECRET_ENCRYPTION_KEY']);
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const ALLOW_CRYPTO = args.includes('--cho-phep-doi-khoa-ma-hoa');
const QUIET_IF_MISSING = args.includes('--neu-co'); // gọi từ .bat: không có .env.render thì bỏ qua êm
const DEPLOY = args.includes('--deploy');
const TEMPLATE = path.join(__dirname, '..', 'docs', 'render-env-mau.txt');

function parseEnv(text) {
  const out = {};
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}
const mask = (v) => (v == null ? '(chưa có)' : v.length <= 6 ? '•'.repeat(v.length) : `${v.slice(0, 3)}…${v.slice(-2)} (${v.length} ký tự)`);

async function api(method, url, key, body) {
  const r = await fetch(API + url, {
    method, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000),
  });
  const text = await r.text();
  let j = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = text; }
  if (!r.ok) {
    const msg = typeof j === 'object' && j?.message ? j.message : String(text).slice(0, 200);
    const hint = r.status === 401 ? ' (RENDER_API_KEY sai hoặc đã bị thu hồi)' : r.status === 404 ? ' (RENDER_SERVICE_ID sai)' : '';
    throw new Error(`Render ${method} ${url.replace(/\/env-vars\/.*/, '/env-vars/…')}: HTTP ${r.status} ${msg}${hint}`);
  }
  return j;
}

async function listRemote(key, sid) {
  const all = {};
  let cursor = null;
  for (let i = 0; i < 20; i += 1) {
    const page = await api('GET', `/services/${sid}/env-vars?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, key);
    const items = Array.isArray(page) ? page : [];
    for (const it of items) {
      const ev = it.envVar || it;
      if (ev?.key) all[ev.key] = ev.value ?? '';
    }
    if (items.length < 100) break;
    cursor = items[items.length - 1].cursor;
    if (!cursor) break;
  }
  return all;
}

(async () => {
  if (args.includes('--tao')) {
    if (fs.existsSync(FILE)) console.log('Đã có .env.render – mở tệp này để sửa.');
    else { fs.copyFileSync(TEMPLATE, FILE); console.log('Đã tạo .env.render từ mẫu. Mở tệp, điền RENDER_API_KEY, RENDER_SERVICE_ID và các biến cho web thật.'); }
    if (process.platform === 'win32') require('node:child_process').spawn('notepad', [FILE], { detached: true, stdio: 'ignore' }).unref();
    process.exit(0);
  }
  if (!fs.existsSync(FILE)) {
    if (QUIET_IF_MISSING) process.exit(0);
    console.error('Chưa có tệp .env.render. Tạo bằng lệnh:  node scripts/sync-render-env.js --tao');
    process.exit(2);
  }
  const local = parseEnv(fs.readFileSync(FILE, 'utf8'));
  const key = local.RENDER_API_KEY || process.env.RENDER_API_KEY;
  // Nhận cả khi dán nguyên địa chỉ trang (https://dashboard.render.com/web/srv-xxxx) – chỉ lấy phần srv-…
  const sidRaw = String(local.RENDER_SERVICE_ID || process.env.RENDER_SERVICE_ID || '');
  const sid = (/(srv-[a-z0-9]+)/i.exec(sidRaw) || [])[1] || sidRaw;
  if (!key || !sid) {
    console.error('[Render] Thiếu RENDER_API_KEY hoặc RENDER_SERVICE_ID trong .env.render – bỏ qua đồng bộ biến môi trường.');
    process.exit(QUIET_IF_MISSING ? 0 : 2);
  }
  if (DEPLOY) {
    const d = await api('POST', `/services/${sid}/deploys`, key, {});
    console.log(`[Render] Đã yêu cầu triển khai lại (${d?.id || 'ok'}) để áp dụng biến môi trường mới – khoảng 3–5 phút.`);
    process.exit(0);
  }
  const wanted = Object.fromEntries(Object.entries(local).filter(([k, v]) => !META.has(k) && v !== ''));

  // Chặn những giá trị chắc chắn làm hỏng web thật
  const blocked = [];
  if (wanted.DATABASE_URL && /@(localhost|127\.0\.0\.1|db|postgres|host\.docker\.internal)[:/]/i.test(wanted.DATABASE_URL)) {
    blocked.push('DATABASE_URL trỏ tới máy cá nhân/Docker – Render sẽ mất CSDL');
    delete wanted.DATABASE_URL;
  }
  if (wanted.NODE_ENV && wanted.NODE_ENV !== 'production') { blocked.push(`NODE_ENV=${wanted.NODE_ENV} (Render phải là production)`); delete wanted.NODE_ENV; }
  if (wanted.RATE_LIMIT_ENABLED === 'false') { blocked.push('RATE_LIMIT_ENABLED=false (tắt chặn spam trên web thật)'); delete wanted.RATE_LIMIT_ENABLED; }

  console.log(`[Render] Đọc biến môi trường hiện tại của dịch vụ ${sid}…`);
  const remote = await listRemote(key, sid);
  const changes = [];
  for (const [k, v] of Object.entries(wanted)) {
    if (remote[k] === v) continue;
    if (CRYPTO_KEYS.has(k) && k in remote && !ALLOW_CRYPTO) {
      blocked.push(`${k} khác trên Render – đổi sẽ không giải mã được khóa AI đã lưu (thêm --cho-phep-doi-khoa-ma-hoa nếu thật sự muốn)`);
      continue;
    }
    if (k === 'SECRET_ENCRYPTION_KEY' && !(k in remote) && !ALLOW_CRYPTO) {
      blocked.push('SECRET_ENCRYPTION_KEY chưa có trên Render: thêm vào sẽ thay chìa khóa mã hóa đang dùng (VISITOR_HASH_SECRET) -> khóa AI đã lưu không giải mã được');
      continue;
    }
    changes.push({ k, v, isNew: !(k in remote) });
  }

  for (const b of blocked) console.log(`  ⛔ Bỏ qua: ${b}`);
  if (!changes.length) {
    console.log('[Render] Biến môi trường đã khớp, không cần cập nhật.');
    process.exit(0);
  }
  for (const c of changes) console.log(`  ${c.isNew ? '+ thêm' : '~ sửa '} ${c.k}: ${c.isNew ? '' : `${mask(remote[c.k])} -> `}${mask(c.v)}`);
  if (DRY) { console.log('[Render] --dry-run: chưa gửi gì.'); process.exit(0); }
  for (const c of changes) await api('PUT', `/services/${sid}/env-vars/${encodeURIComponent(c.k)}`, key, { value: c.v });
  console.log(`[Render] Đã cập nhật ${changes.length} biến. Render áp dụng ở lần triển khai tiếp theo (ngay sau khi đẩy mã).`);
  process.exit(10);
})().catch((err) => {
  console.error(`[Render] Đồng bộ biến môi trường lỗi: ${err.message}`);
  process.exit(1);
});
