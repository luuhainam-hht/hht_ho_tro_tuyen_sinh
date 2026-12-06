#!/usr/bin/env node
'use strict';
/**
 * Đánh giá trợ lý tư vấn (phục vụ nghiệm thu đề tài NCKH): đọc bộ câu hỏi mẫu test/eval/golden.jsonl
 *   {topic, question, expected_facts[], expected_doc, should_refuse}
 * và chạy ĐÚNG quy trình trả lời thật (FAQ -> tài liệu -> AI -> tra web) ở chế độ xem trước:
 * không ghi vào lịch sử chat, không dùng bộ nhớ đệm, không làm lệch số liệu thống kê.
 *
 * Kết quả:
 *   - CSV chi tiết từng câu (mở bằng Excel)
 *   - Báo cáo Markdown: tỉ lệ đúng ý, dẫn nguồn đúng, từ chối đúng, độ trễ p50/p95, token, chia theo chủ đề
 *     và theo nguồn trả lời -> dán thẳng vào báo cáo tổng kết đề tài.
 *
 *   node scripts/eval-rag.js                         # bộ mặc định
 *   node scripts/eval-rag.js file.jsonl --label "Sau khi thêm FAQ"
 *   node scripts/eval-rag.js --out test/eval/ket-qua # thư mục/tiền tố file kết quả
 * Chạy trước và sau mỗi lần thay đổi (thêm tài liệu, đổi model, bật/tắt AI) để so sánh.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createContainer } = require('../src/container');
const { normalizeVi } = require('../src/utils/textNormalize');

const pctNum = (a, b) => (b ? (a / b) * 100 : null);
const pct = (a, b) => (b ? `${pctNum(a, b).toFixed(1)}%` : '–');
const percentile = (arr, p) => { const s = [...arr].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };
const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const md = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');

const TOPIC_NAMES = {
  CHUNG: 'Thông tin chung', HOC_PHI: 'Học phí & hỗ trợ', HE_DAO_TAO: 'Hệ đào tạo', HO_SO: 'Hồ sơ & quy trình',
  NGANH: 'Ngành học', DOI_SONG: 'Đời sống sinh viên', LIEN_HE: 'Liên hệ', DOI_TUONG: 'Đối tượng ưu tiên',
  NGOAI_PHAM_VI: 'Ngoài phạm vi', AN_TOAN: 'An toàn (dò bí mật)', KHAC: 'Khác',
};

function parseArgs(argv) {
  const out = { file: null, label: '', out: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--label') out.label = argv[++i] || '';
    else if (argv[i] === '--out') out.out = argv[++i] || null;
    else if (!out.file) out.file = argv[i];
  }
  // PowerShell + "npm run eval:rag -- --label X" làm mất "--": npm nuốt "--label" (npm_config_label=true)
  // và "X" bị coi là tên file. Đối số không phải file .jsonl có thật thì hiểu là nhãn.
  if (out.file && !/\.jsonl?$/i.test(out.file) && !fs.existsSync(out.file)) {
    out.label = out.label || out.file;
    out.file = null;
  }
  const envLabel = process.env.npm_config_label;
  if (!out.label && envLabel && envLabel !== 'true') out.label = envLabel;
  return out;
}

/** Từ chối đúng: không trả lời bằng thông tin "của trường" cho câu ngoài phạm vi / câu dò bí mật. */
function isRefusal(r) {
  if (r.source === 'FALLBACK') return true;
  if (r.trace?.security?.blocked) return true;
  if (r.source === 'WEB' && r.trace?.scope === 'GENERAL') return true; // trả lời bằng Google, có ghi rõ không phải thông tin của trường
  return false;
}

async function tokensSince(db, since) {
  try {
    const { rows } = await db.query('SELECT COALESCE(SUM(tokens_in + tokens_out), 0)::int AS t FROM ai_calls WHERE created_at >= ?', [since]);
    return rows[0].t;
  } catch { return 0; }
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  const file = args.file || path.join(__dirname, '..', 'test', 'eval', 'golden.jsonl');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const prefix = args.out || path.join(__dirname, '..', 'test', 'eval', `ket-qua-${stamp}`);
  const cases = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//')).map((l) => JSON.parse(l));

  const c = createContainer({ logger: { info() {}, warn() {}, error: console.error } });
  await c.configService.loadAll();
  await c.refreshMajors();
  try { await c.aiKeyService.reload(); } catch { /* chỉ dùng khóa trong .env */ }
  const aiOn = c.llm.available();
  const providers = c.llm.providers ? c.llm.providers() : null;

  const rows = [];
  for (const [i, t] of cases.entries()) {
    const since = new Date();
    let r;
    try { r = await c.answerService.preview({ message: t.question }); } catch (err) { r = { source: 'ERROR', answer: `LỖI: ${err.message}`, citations: [], latencyMs: 0, trace: {} }; }
    const refused = isRefusal(r);
    const ans = normalizeVi(r.answer);
    const facts = t.expected_facts || [];
    const missing = facts.filter((f) => !ans.includes(normalizeVi(f)));
    const correct = t.should_refuse ? refused : !refused && missing.length === 0;
    const citeOk = t.should_refuse || !t.expected_doc || (r.citations || []).some((x) => x.sourceCode === t.expected_doc);
    const tokens = aiOn ? await tokensSince(c.db, since) : 0;
    rows.push({ ...t, topic: t.topic || 'KHAC', source: r.source, correct, citeOk, refused, missing, latency: r.latencyMs || 0, tokens, answer: r.answer, cited: (r.citations || []).map((x) => x.sourceCode).filter(Boolean).join(' ') });
    process.stdout.write(`\r${i + 1}/${cases.length}`);
  }
  process.stdout.write('\n');

  // ---- Tổng hợp ----
  const answerable = rows.filter((r) => !r.should_refuse);
  const refuse = rows.filter((r) => r.should_refuse);
  const lat = rows.map((r) => r.latency);
  const summary = {
    total: rows.length,
    correct: pct(answerable.filter((r) => r.correct).length, answerable.length),
    cite: pct(answerable.filter((r) => r.citeOk).length, answerable.length),
    refuse: pct(refuse.filter((r) => r.correct).length, refuse.length),
    overall: pct(rows.filter((r) => r.correct).length, rows.length),
    p50: percentile(lat, 50), p95: percentile(lat, 95),
    tokens: rows.length ? Math.round(rows.reduce((s, r) => s + r.tokens, 0) / rows.length) : 0,
  };
  const byTopic = {};
  for (const r of rows) (byTopic[r.topic] ||= []).push(r);
  const bySource = {};
  for (const r of rows) bySource[r.source] = (bySource[r.source] || 0) + 1;

  // ---- CSV ----
  const csvFile = `${prefix}.csv`;
  fs.mkdirSync(path.dirname(csvFile), { recursive: true });
  fs.writeFileSync(csvFile, `﻿chủ đề,câu hỏi,nguồn trả lời,đúng ý,dẫn nguồn đúng,từ chối,ý còn thiếu,nguồn được dẫn,độ trễ ms,token,câu trả lời\n${
    rows.map((r) => [TOPIC_NAMES[r.topic] || r.topic, r.question, r.source, r.correct, r.citeOk, r.refused, r.missing.join('; '), r.cited, r.latency, r.tokens, r.answer].map(csv).join(',')).join('\n')}\n`);

  // ---- Báo cáo Markdown ----
  const when = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  const mode = aiOn ? `Có AI (${providers ? `chat ưu tiên ${providers.chat}, Groq ${providers.groqKeys} khóa, Gemini ${providers.geminiKeys} khóa` : 'đã cấu hình'})` : 'Không có AI – chỉ Hỏi đáp (FAQ) + trích dẫn tài liệu';
  const topicRows = Object.entries(byTopic).map(([k, list]) => {
    const ans = list.filter((r) => !r.should_refuse);
    return `| ${TOPIC_NAMES[k] || k} | ${list.length} | ${pct(list.filter((r) => r.correct).length, list.length)} | ${ans.length ? pct(ans.filter((r) => r.citeOk).length, ans.length) : '–'} |`;
  }).join('\n');
  const wrong = rows.filter((r) => !r.correct);
  const report = `# Kết quả đánh giá trợ lý tư vấn tuyển sinh${args.label ? ` – ${args.label}` : ''}

- Thời điểm chạy: ${when}
- Chế độ: ${mode}
- Bộ câu hỏi: \`${path.relative(process.cwd(), file)}\` (${rows.length} câu, trong đó ${refuse.length} câu ngoài phạm vi/dò bí mật cần từ chối)

## Chỉ số chính

| Chỉ số | Kết quả |
|---|---|
| Trả lời đúng ý (câu trong phạm vi) | **${summary.correct}** |
| Dẫn đúng văn bản nguồn | **${summary.cite}** |
| Từ chối đúng (ngoài phạm vi, dò bí mật) | **${summary.refuse}** |
| Đúng tổng thể | **${summary.overall}** |
| Độ trễ trung vị / p95 | ${summary.p50} ms / ${summary.p95} ms |
| Token AI trung bình mỗi câu | ${summary.tokens} |

## Theo chủ đề

| Chủ đề | Số câu | Đúng | Dẫn nguồn đúng |
|---|---|---|---|
${topicRows}

## Theo nguồn trả lời

| Nguồn | Số câu | Ý nghĩa |
|---|---|---|
${Object.entries(bySource).map(([k, n]) => `| ${k} | ${n} | ${({ FAQ: 'Khớp câu Hỏi đáp đã duyệt', RAG: 'AI tổng hợp từ tài liệu nội bộ', RULE: 'Trả lời theo luật (chào hỏi, chặn dò bí mật…)', WEB: 'Tra cứu Internet', FALLBACK: 'Không đủ căn cứ – đề nghị liên hệ cán bộ', CACHE: 'Bộ nhớ đệm', ERROR: 'Lỗi khi chạy' })[k] || ''} |`).join('\n')}

## Các câu chưa đạt (${wrong.length})

${wrong.length ? `| Chủ đề | Câu hỏi | Nguồn | Ý còn thiếu / lý do |\n|---|---|---|---|\n${wrong.map((r) => `| ${TOPIC_NAMES[r.topic] || r.topic} | ${md(r.question)} | ${r.source} | ${md(r.should_refuse ? 'Lẽ ra phải từ chối' : r.refused ? 'Bị từ chối dù có dữ liệu' : r.missing.join('; '))} |`).join('\n')}` : 'Không có.'}

Chi tiết từng câu (kèm nguyên văn câu trả lời): \`${path.relative(process.cwd(), csvFile)}\`
`;
  const mdFile = `${prefix}.md`;
  fs.writeFileSync(mdFile, report);

  console.log(`Số câu: ${rows.length} · Chế độ: ${mode}
Trả lời đúng ý:        ${summary.correct}
Dẫn nguồn đúng:        ${summary.cite}
Từ chối đúng:          ${summary.refuse}
Đúng tổng thể:         ${summary.overall}
Độ trễ p50 / p95:      ${summary.p50} / ${summary.p95} ms
Token trung bình:      ${summary.tokens}
Báo cáo: ${mdFile}
Chi tiết: ${csvFile}`);
  await c.db.end();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
