#!/usr/bin/env node
'use strict';
/**
 * Thử chịu tải (không cần cài thêm thư viện): mô phỏng N thí sinh cùng lúc mở trang, xem thông tin, hỏi trợ lý.
 *
 *   node scripts/load-test.js                         # máy local http://127.0.0.1:3000, 50 người, 30 giây
 *   (cần chạy máy chủ trước ở cửa sổ khác: npm start)
 *   node scripts/load-test.js --url https://... --users 200 --seconds 60
 *   npm run load -- --users 100          (PowerShell: npm run load 100 60  = 100 người, 60 giây)
 *
 * Mỗi "người" lặp: mở trang chủ -> tải /api/meta -> tạo phiên chat -> hỏi 1 câu (lấy từ danh sách câu hay hỏi)
 * -> đợi 0,5–2 giây (như người đọc) -> lặp lại. In p50/p95/p99, số yêu cầu/giây, tỉ lệ lỗi theo từng loại.
 *
 * Lưu ý: máy chủ có giới hạn tần suất theo IP (chống spam) nên chạy từ MỘT máy sẽ gặp nhiều 429 – đó là bảo vệ
 * hoạt động đúng. Đo năng lực thật trên máy thử nghiệm: đặt RATE_LIMIT_ENABLED=false cho máy chủ đó (KHÔNG làm trên bản thật).
 * Câu hỏi đi vào AI sẽ tốn lượt gọi AI: mặc định chỉ hỏi câu có sẵn trong Hỏi đáp (FAQ) – thêm --ai để hỏi câu tự do.
 */
const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
// 127.0.0.1 thay vì localhost: trên Windows "localhost" có thể trỏ sang IPv6 (::1) trong khi máy chủ chỉ nghe IPv4 -> lỗi kết nối
const BASE = String(opt('url', `http://127.0.0.1:${process.env.PORT || 3000}`)).replace(/\/$/, '');
// PowerShell (npm 10+) có thể nuốt "--" của "npm run load -- --users 200" -> chỉ còn "200 60": nhận cả dạng số trơn.
const nums = args.filter((x) => /^\d+$/.test(x) && !['--users', '--seconds'].includes(args[args.indexOf(x) - 1]));
const USERS = Number(opt('users', nums[0] ?? 50));
const SECONDS = Number(opt('seconds', nums[1] ?? 30));
const USE_AI = args.includes('--ai');

const FAQ_QUESTIONS = ['Học phí ngành Công nghệ thông tin bao nhiêu?', 'Trường ở đâu?', 'Hồ sơ nhập học gồm những gì?', 'Có ký túc xá không?', 'Xét tuyển học bạ thế nào?'];
const FREE_QUESTIONS = ['Em thích sửa xe thì nên học ngành gì?', 'Học xong ngành điện có dễ xin việc không?', 'Em học lực trung bình có đỗ không?'];

const stats = new Map(); // tên -> {ms: [], codes: {}}
const firstErrors = new Map(); // loại lỗi -> thông điệp đầu tiên (để biết nguyên nhân)
function record(name, ms, status) {
  if (!stats.has(name)) stats.set(name, { ms: [], codes: {} });
  const s = stats.get(name);
  s.ms.push(ms);
  s.codes[status] = (s.codes[status] || 0) + 1;
}
async function call(name, path, init = {}) {
  const t = performance.now();
  try {
    const r = await fetch(BASE + path, { ...init, headers: { Origin: BASE, 'Content-Type': 'application/json', 'User-Agent': 'hht-load-test', ...(init.headers || {}) }, signal: AbortSignal.timeout(30_000) });
    const body = await r.text();
    record(name, performance.now() - t, r.status);
    return { status: r.status, body };
  } catch (err) {
    const kind = err.name === 'TimeoutError' ? 'timeout' : 'network';
    if (!firstErrors.has(kind)) firstErrors.set(kind, `${err.cause?.code || ''} ${err.cause?.message || err.message}`.trim());
    record(name, performance.now() - t, kind);
    return { status: 0, body: '' };
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (a) => a[Math.floor(Math.random() * a.length)];

async function user(deadline) {
  while (Date.now() < deadline) {
    await call('Trang chủ', '/');
    await call('Thông tin (/api/meta)', '/api/meta');
    const s = await call('Tạo phiên chat', '/api/chat/sessions', { method: 'POST', body: '{}' });
    let sessionId = null;
    try { sessionId = JSON.parse(s.body).sessionId; } catch { /* lỗi đã ghi */ }
    if (sessionId) {
      const q = USE_AI && Math.random() < 0.5 ? pick(FREE_QUESTIONS) : pick(FAQ_QUESTIONS);
      await call('Hỏi trợ lý', '/api/chat/messages', { method: 'POST', body: JSON.stringify({ sessionId, message: q }) });
    }
    await sleep(500 + Math.random() * 1500);
  }
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

/** Kiểm tra máy chủ có đang chạy không trước khi thử tải – tránh in bảng toàn lỗi khó hiểu. */
async function preflight() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) return true;
    console.error(`❌ ${BASE}/api/health trả mã ${r.status} – máy chủ đang lỗi.`);
  } catch (err) {
    const code = err.cause?.code || err.name;
    console.error(`❌ Không kết nối được ${BASE} (${code}).`);
    if (code === 'ECONNREFUSED') console.error('   Máy chủ chưa chạy. Mở một cửa sổ PowerShell khác, vào thư mục dự án, chạy:  npm start\n   Đợi dòng "đang chạy" rồi chạy lại:  npm run load');
    else console.error('   Kiểm tra địa chỉ --url, mạng, hoặc tường lửa.');
  }
  return false;
}

(async () => {
  if (!(await preflight())) process.exit(2);
  console.log(`Thử tải ${BASE}: ${USERS} người cùng lúc trong ${SECONDS} giây${USE_AI ? ' (có câu hỏi vào AI)' : ''}…`);
  const t0 = Date.now();
  const deadline = t0 + SECONDS * 1000;
  // Vào dần trong 5 giây như người thật, không dồn cùng một mili-giây
  await Promise.all(Array.from({ length: USERS }, (_, i) => sleep((i / USERS) * 5000).then(() => user(deadline))));
  const elapsed = (Date.now() - t0) / 1000;
  let total = 0; let errors = 0; let limited = 0;
  const rows = [];
  for (const [name, s] of stats) {
    const sorted = s.ms.slice().sort((a, b) => a - b);
    const n = sorted.length;
    total += n;
    const err = Object.entries(s.codes).filter(([c]) => !/^[23]/.test(c) && c !== '429').reduce((a, [, v]) => a + v, 0);
    errors += err;
    limited += s.codes['429'] || 0;
    rows.push({ 'Yêu cầu': name, 'Số lượt': n, 'p50 (ms)': Math.round(pct(sorted, 50)), 'p95 (ms)': Math.round(pct(sorted, 95)), 'p99 (ms)': Math.round(pct(sorted, 99)), 'Mã trả về': JSON.stringify(s.codes) });
  }
  console.table(rows);
  for (const [k, m] of firstErrors) console.log(`Lỗi "${k}" đầu tiên: ${m}`);
  console.log(`Tổng ${total} yêu cầu trong ${elapsed.toFixed(1)} giây = ${(total / elapsed).toFixed(1)} yêu cầu/giây · lỗi ${errors} (${((errors / Math.max(1, total)) * 100).toFixed(2)}%) · bị giới hạn tần suất (429) ${limited}`);
  const p95 = Math.max(...rows.map((r) => r['p95 (ms)']));
  const verdict = errors / Math.max(1, total) > 0.01 ? '❌ Lỗi > 1%' : p95 > 2000 ? '🟡 Chạy được nhưng chậm (p95 > 2 giây)' : '✅ Đạt (lỗi < 1%, p95 < 2 giây)';
  console.log(verdict);
  process.exit(errors / Math.max(1, total) > 0.01 ? 1 : 0);
})();
