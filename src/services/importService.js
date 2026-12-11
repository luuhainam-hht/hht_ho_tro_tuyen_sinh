'use strict';
/**
 * Nhập liệu AI: cán bộ tải file Excel/CSV (hoặc dán bảng, hoặc gõ yêu cầu bằng lời) -> hệ thống nhận ra bảng là gì
 * (Ngành học, Kinh phí nhập học, Hỏi đáp), dòng tiêu đề, cột nào là trường nào (AI nếu có khóa, không thì theo tên cột)
 * -> so với dữ liệu hiện có: Thêm mới / Cập nhật (cũ -> mới) / Không đổi / Lỗi, ô nào máy phải đoán thì tô vàng
 * -> cán bộ xem, sửa, chọn dòng rồi bấm Nạp. Không có gì được ghi vào dữ liệu thật trước khi bấm Nạp.
 *
 * Một "lô" (import_batches) giữ nguyên bảng gốc + cách ghép cột + lựa chọn/sửa từng dòng, nên "So lại với dữ liệu mới
 * nhất" chỉ cần tính lại. Mỗi dòng nạp đi qua cùng kiểm tra và nhật ký như khi sửa tay.
 */
const ExcelJS = require('exceljs');
const { HttpError } = require('../utils/httpError');
const auditRepository = require('../repositories/auditRepository');
const majorRepository = require('../repositories/majorRepository');
const majorProgramRepository = require('../repositories/majorProgramRepository');
const { LEVEL_LIST, TOPICS } = require('../constants/catalog');
const { KINDS: FEE_KINDS } = require('./feeService');

const MAX_ROWS = 2000;
const MAX_COLS = 40;
const MAX_SHEETS = 10;
const MAJOR_CODE = /^[A-Za-z0-9._-]{2,30}$/;

// ---------------------------------------------------------------------------------------------------------------
// Chữ: bỏ dấu, chữ thường – dùng để so tên cột, tên ngành, tên khoa.
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
  .replace(/[^a-z0-9%+]+/g, ' ').trim();
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
function slugCode(name) {
  return String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'D').toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30).replace(/_+$/, '');
}
const money = (n) => (n === null || n === undefined ? '' : `${Number(n).toLocaleString('vi-VN')} đ`);

/** "2,1 - 2,5 triệu" -> [2100000, 2500000]; "350.000" -> [350000]; "5 triệu" -> [5000000]. guess=true khi phải đoán đơn vị. */
function parseMoney(raw) {
  const s = clean(raw).toLowerCase();
  if (!s) return { values: [] };
  const parts = s.split(/\s*(?:-|–|—|~|đến|den|tới)\s*/).filter(Boolean).slice(0, 2);
  const unitOf = (p) => (/(tri[eệ]u|tr\b|m\b)/.test(p) ? 1e6 : /(ngh[iì]n|ng[aà]n|k\b)/.test(p) ? 1e3 : null);
  const lastUnit = unitOf(parts[parts.length - 1]);
  let guess = false;
  const values = [];
  for (const p of parts) {
    const m = /(\d[\d.,\s]*)/.exec(p);
    if (!m) return { error: `"${clean(raw)}" không đọc được thành số tiền` };
    let t = m[1].replace(/\s/g, '');
    const unit = unitOf(p) ?? lastUnit;
    let n;
    if (/^\d{1,3}([.,]\d{3})+$/.test(t) && (!unit || /[.,]\d{3}[.,]/.test(t))) n = Number(t.replace(/[.,]/g, ''));
    else n = Number(t.replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(n)) return { error: `"${clean(raw)}" không đọc được thành số tiền` };
    if (unit) n *= unit;
    else if (n > 0 && n < 1000) { n *= 1e6; guess = true; } // "2,2" trong cột học phí: hiểu là triệu đồng
    values.push(Math.round(n));
  }
  const leftover = norm(s).replace(/\b(trieu|tr|nghin|ngan|k|d|vnd|dong|thang|nam|ky|hoc|m)\b/g, '').replace(/[^a-z]/g, '');
  if (leftover) guess = true; // có chữ lạ ngoài đơn vị: vẫn lấy số nhưng báo cần xem lại
  return { values, guess };
}
/** "70%", "70", "0,7" -> "70%". */
function parsePercent(raw) {
  const s = clean(raw);
  if (!s) return { value: null };
  const m = /^(\d{1,3}(?:[.,]\d+)?)\s*%?$/.exec(s);
  if (!m) return { value: s.slice(0, 100), guess: true }; // chữ tự do ("theo NĐ 81") giữ nguyên
  let n = Number(m[1].replace(',', '.'));
  let guess = false;
  if (n > 0 && n <= 1 && /[.,]/.test(m[1])) { n = Math.round(n * 100); guess = true; }
  if (n > 100) return { error: `"${s}" lớn hơn 100%` };
  return { value: `${Math.round(n)}%`, guess };
}
function parseBool(raw) {
  const s = norm(raw);
  if (!s) return { value: null };
  if (/^(co|x|yes|true|1|dang tuyen|con tuyen|tuyen|hien|mo|v)$/.test(s)) return { value: true };
  if (/^(khong|no|false|0|ngung|dung|an|het|tam dung|ngung tuyen)$/.test(s)) return { value: false };
  return { value: null, error: `"${clean(raw)}" không hiểu là Có/Không` };
}
function levelIndex() {
  const idx = new Map();
  const put = (k, code) => { if (k && !idx.has(k)) idx.set(k, code); };
  for (const l of LEVEL_LIST) {
    put(norm(l.code.replace(/_/g, ' ')), l.code); put(norm(l.abbr), l.code); put(norm(l.shortName), l.code); put(norm(l.name), l.code);
  }
  // Viết tắt quen dùng
  const alias = { cd: 'CAO_DANG', 'cao dang': 'CAO_DANG', tc: 'TRUNG_CAP', 'trung cap': 'TRUNG_CAP', sc: 'SO_CAP', 'so cap': 'SO_CAP', '9+': 'HE_9_PLUS', 'he 9+': 'HE_9_PLUS', '9 +': 'HE_9_PLUS', 'he 9': 'HE_9_PLUS' };
  for (const [k, code] of Object.entries(alias)) if (LEVEL_LIST.some((l) => l.code === code)) put(k, code);
  return idx;
}
/** "TC, CĐ" / "Trung cấp và Cao đẳng" -> ['TRUNG_CAP','CAO_DANG']. */
function parseLevels(raw) {
  const s = clean(raw);
  if (!s) return { values: [] };
  const idx = levelIndex();
  const tokens = s.split(/\s*(?:,|;|\/|\svà\s|\sva\s|&|\n)\s*/i).map((t) => t.trim()).filter(Boolean);
  const out = []; const unknown = [];
  for (const t of tokens) {
    const code = idx.get(norm(t)) || idx.get(norm(t).replace(/^he /, ''));
    if (code) { if (!out.includes(code)) out.push(code); } else unknown.push(t);
  }
  if (unknown.length) return { values: out, error: `Không nhận ra hệ: ${unknown.join(', ')}` };
  return { values: out };
}
const levelAbbr = (code) => LEVEL_LIST.find((l) => l.code === code)?.abbr || code;

// ---------------------------------------------------------------------------------------------------------------
// Bảng đích: trường, tên hiển thị, các tên cột hay gặp (đã bỏ dấu).
const KINDS = {
  MAJOR: {
    label: 'Ngành học', perm: 'MAJOR_MANAGE',
    fields: {
      code: ['Mã ngành', ['ma nganh', 'ma', 'code', 'ma nganh nghe']],
      name: ['Tên ngành', ['ten nganh', 'nganh', 'ten nghe', 'nganh nghe', 'ten nganh nghe', 'nganh dao tao']],
      faculty: ['Khoa', ['khoa', 'don vi', 'khoa quan ly']],
      levels: ['Hệ tuyển sinh', ['he', 'he dao tao', 'he tuyen sinh', 'trinh do', 'cap bac', 'he tuyen']],
      tuition: ['Học phí/tháng (khoảng)', ['hoc phi', 'hoc phi thang', 'hoc phi 1 thang', 'muc hoc phi', 'hoc phi trieu thang', 'hoc phi dong thang']],
      stateSupport: ['Nhà nước hỗ trợ (%)', ['nha nuoc ho tro', 'nn ho tro', 'ho tro nha nuoc', 'mien giam', 'nha nuoc', 'ho tro hoc phi']],
      enterpriseSupport: ['Doanh nghiệp hỗ trợ (%)', ['doanh nghiep ho tro', 'dn ho tro', 'ho tro doanh nghiep', 'doanh nghiep']],
      occupationCode: ['Mã nghề', ['ma nghe', 'ma nghe nha nuoc', 'ma so nghe']],
      duration: ['Thời gian học', ['thoi gian', 'thoi gian hoc', 'thoi gian dao tao', 'so nam']],
      isActive: ['Đang tuyển', ['dang tuyen', 'con tuyen', 'trang thai', 'tuyen sinh']],
      description: ['Giới thiệu ngành', ['gioi thieu', 'mo ta', 'gioi thieu nganh']],
      internalNote: ['Ghi chú nội bộ', ['ghi chu', 'ghi chu noi bo']],
    },
    required: ['name'],
  },
  FEE: {
    label: 'Kinh phí nhập học (học phí, khoản thu, học bổng...)', perm: 'FEE_MANAGE',
    fields: {
      kind: ['Loại khoản', ['loai khoan', 'loai', 'nhom', 'nhom khoan', 'phan loai']],
      title: ['Tên khoản', ['ten khoan', 'khoan', 'khoan thu', 'noi dung', 'ten', 'khoan muc', 'ten hoc bong']],
      amount: ['Số tiền (đ)', ['so tien', 'muc thu', 'so tien d', 'muc', 'tien', 'gia tri', 'muc hoc bong', 'thanh tien']],
      amountText: ['Mức bằng chữ', ['muc bang chu', 'bang chu']],
      major: ['Ngành (trống = mọi ngành)', ['nganh', 'ap dung nganh', 'nganh ap dung', 'ma nganh']],
      level: ['Hệ (trống = mọi hệ)', ['he', 'he dao tao', 'ap dung he']],
      condition: ['Điều kiện áp dụng', ['dieu kien', 'dieu kien ap dung', 'doi tuong', 'doi tuong ap dung']],
      inTuition: ['Đã gồm trong học phí', ['trong hoc phi', 'da gom trong hoc phi', 'gom trong hoc phi']],
      note: ['Ghi chú', ['ghi chu']],
    },
    required: ['title'],
  },
  FAQ: {
    label: 'Hỏi đáp (FAQ)', perm: 'FAQ_EDIT',
    fields: {
      question: ['Câu hỏi', ['cau hoi', 'hoi', 'question']],
      answer: ['Trả lời', ['tra loi', 'cau tra loi', 'dap', 'answer', 'noi dung tra loi']],
      topic: ['Chủ đề', ['chu de', 'nhom', 'nhom cau hoi', 'topic']],
    },
    required: ['question'],
  },
};
const KIND_KEYS = Object.keys(KINDS);

/** Tên cột -> trường (so khớp đúng trước, rồi "chứa"). */
function matchField(kind, header) {
  const h = norm(header);
  if (!h) return null;
  const f = KINDS[kind].fields;
  for (const [k, [, syn]] of Object.entries(f)) if (syn.includes(h)) return k;
  let best = null; let bestLen = 0;
  for (const [k, [, syn]] of Object.entries(f)) {
    for (const s of syn) if (s.length >= 3 && (h.startsWith(s) || h.includes(` ${s}`) || h.includes(s)) && s.length > bestLen) { best = k; bestLen = s.length; }
  }
  return best;
}

/** Đoán bảng: thử từng loại × 10 dòng đầu, chọn dòng tiêu đề khớp nhiều trường nhất. */
function detectTable(grid) {
  let best = { kind: null, headerRow: 0, mapping: {}, score: 0 };
  for (let r = 0; r < Math.min(10, grid.length); r += 1) {
    const row = grid[r] || [];
    if (row.filter((x) => clean(x)).length < 2) continue;
    for (const kind of KIND_KEYS) {
      const mapping = {}; const used = new Set();
      row.forEach((h, ci) => { const f = matchField(kind, h); if (f && !used.has(f)) { mapping[ci] = f; used.add(f); } });
      const req = KINDS[kind].required.every((k) => used.has(k)) ? 1 : 0;
      const score = used.size + req * 2;
      if (score > best.score) best = { kind, headerRow: r, mapping, score };
    }
  }
  if (!best.kind) return { kind: 'MAJOR', headerRow: 0, mapping: {}, confidence: 0, mapper: 'NAME' };
  const n = Object.keys(KINDS[best.kind].fields).length;
  const confidence = Math.min(0.9, Math.round((Object.keys(best.mapping).length / Math.min(n, 6)) * 60) / 100 + 0.3);
  return { kind: best.kind, headerRow: best.headerRow, mapping: best.mapping, confidence: Math.min(confidence, 0.6), mapper: 'NAME' };
}

// ---------------------------------------------------------------------------------------------------------------
// Đọc file
function cellText(cell) {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return `${String(v.getDate()).padStart(2, '0')}/${String(v.getMonth() + 1).padStart(2, '0')}/${v.getFullYear()}`;
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.result !== undefined) return v.result instanceof Date ? cellText({ value: v.result }) : String(v.result ?? '');
    if (v.text) return String(v.text);
    if (v.error) return '';
  }
  return String(v);
}
async function readXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { throw new HttpError(400, 'Không đọc được file Excel (.xlsx). File có thể bị hỏng hoặc là định dạng .xls cũ – lưu lại thành .xlsx rồi tải lên.'); }
  const sheets = [];
  wb.eachSheet((ws) => {
    if (sheets.length >= MAX_SHEETS || ws.state === 'hidden') return;
    const grid = [];
    ws.eachRow({ includeEmpty: true }, (row, rn) => {
      if (rn > MAX_ROWS + 10) return;
      const out = [];
      for (let ci = 1; ci <= Math.min(ws.columnCount || row.cellCount, MAX_COLS); ci += 1) out.push(clean(cellText(row.getCell(ci))));
      grid[rn - 1] = out;
    });
    for (let i = 0; i < grid.length; i += 1) if (!grid[i]) grid[i] = [];
    const trimmed = trimGrid(grid);
    if (trimmed.length) sheets.push({ name: ws.name, grid: trimmed });
  });
  return sheets;
}
function parseDelimited(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const first = src.split('\n').find((l) => l.trim()) || '';
  const delim = first.includes('\t') ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
  const rows = []; let row = []; let cur = ''; let q = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i += 1; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"' && !cur) q = true;
    else if (ch === delim) { row.push(clean(cur)); cur = ''; } else if (ch === '\n') { row.push(clean(cur)); rows.push(row); row = []; cur = ''; } else cur += ch;
    if (rows.length > MAX_ROWS + 10) break;
  }
  if (cur || row.length) { row.push(clean(cur)); rows.push(row); }
  return trimGrid(rows.map((r) => r.slice(0, MAX_COLS)));
}
function trimGrid(grid) {
  let last = grid.length - 1;
  while (last >= 0 && !(grid[last] || []).some((x) => x)) last -= 1;
  const rows = grid.slice(0, last + 1).slice(0, MAX_ROWS + 10);
  const width = Math.max(0, ...rows.map((r) => { let w = r.length; while (w > 0 && !r[w - 1]) w -= 1; return w; }));
  return rows.map((r) => Array.from({ length: width }, (_, i) => r[i] || ''));
}

// ---------------------------------------------------------------------------------------------------------------
function createImportService({ db, configService, llm = null, feeService, faqService, logger = console, broadcast = () => {} }) {
  const year = () => configService.get('CURRENT_ADMISSION_YEAR');
  const aiOn = () => Boolean(llm?.available?.());

  async function aiDetect(sheet) {
    const sample = sheet.grid.slice(0, 12).map((r, i) => `${i + 1}: ${r.map((x, ci) => `[${ci}] ${x.slice(0, 40)}`).join(' | ')}`).join('\n');
    const schema = Object.fromEntries(KIND_KEYS.map((k) => [k, { label: KINDS[k].label, fields: Object.fromEntries(Object.entries(KINDS[k].fields).map(([f, [l]]) => [f, l])) }]));
    const res = await llm.generate({
      task: 'ANALYTICS', json: true, maxTokens: 700, temperature: 0, timeoutMs: 40_000,
      system: 'Bạn ghép bảng Excel của Phòng Tuyển sinh vào cơ sở dữ liệu. Trả JSON: {"kind": một trong các loại, "headerRow": số thứ tự dòng tiêu đề (bắt đầu 1), "mapping": {"chỉ số cột": "tên trường"}, "confidence": 0..1}. Chỉ ghép cột chắc chắn; cột không thuộc trường nào thì bỏ qua.',
      prompt: `Các loại bảng và trường:\n${JSON.stringify(schema)}\n\nBảng "${sheet.name}" (dòng: [chỉ số cột] giá trị):\n${sample}`,
    });
    const j = JSON.parse(String(res.text).replace(/^```(?:json)?\s*|\s*```$/g, ''));
    if (!KINDS[j.kind]) throw new Error('AI trả loại bảng lạ');
    const mapping = {};
    const used = new Set();
    for (const [ci, f] of Object.entries(j.mapping || {})) {
      if (KINDS[j.kind].fields[f] && !used.has(f) && Number(ci) >= 0 && Number(ci) < MAX_COLS) { mapping[Number(ci)] = f; used.add(f); }
    }
    const headerRow = Math.max(0, Math.min(sheet.grid.length - 1, (Number(j.headerRow) || 1) - 1));
    return { kind: j.kind, headerRow, mapping, confidence: Math.max(0, Math.min(1, Number(j.confidence) || 0.7)), mapper: 'AI' };
  }

  async function detectSheet(sheet, warnings) {
    if (aiOn()) {
      try { return await aiDetect(sheet); } catch (err) {
        logger.warn('[import] AI không ghép được cột:', err.message);
        warnings.push(`${sheet.name}: AI không ghép được cột (${String(err.message).slice(0, 80)}) – đã ghép theo tên cột. Hãy kiểm tra lại phần ghép cột.`);
      }
    } else warnings.push(`${sheet.name}: Chưa có khóa AI: ghép cột theo tên cột. Hãy kiểm tra lại phần ghép cột.`);
    return detectTable(sheet.grid);
  }

  // ----- Tạo lô -----
  async function createFromFile({ buffer, fileName, actor }) {
    const name = String(fileName || 'du-lieu').slice(0, 200);
    let sheets;
    if (/\.xlsx$/i.test(name)) sheets = await readXlsx(buffer);
    else if (/\.(csv|tsv|txt)$/i.test(name)) sheets = [{ name: name.replace(/\.[^.]+$/, ''), grid: parseDelimited(buffer.toString('utf8').replace(/^﻿/, '')) }];
    else throw new HttpError(400, 'Chỉ nhận file .xlsx, .csv hoặc .tsv');
    return saveBatch({ title: name, source: 'FILE', sheets, actor });
  }
  async function createFromPaste({ text, title, actor }) {
    const grid = parseDelimited(text);
    if (grid.length < 2) throw new HttpError(400, 'Dán ít nhất 2 dòng (dòng tiêu đề + dữ liệu), các cột cách nhau bằng Tab (chép từ Excel) hoặc dấu phẩy');
    return saveBatch({ title: String(title || 'Bảng dán').slice(0, 200), source: 'PASTE', sheets: [{ name: 'Bảng dán', grid }], actor });
  }
  /** Yêu cầu bằng lời ("Chuyển ngành Cơ điện tử sang khoa Kỹ thuật Điện – Điện tử") -> AI đổi thành các dòng thay đổi để duyệt. */
  async function createFromCommand({ text, actor }) {
    const instruction = clean(text).slice(0, 2000);
    if (instruction.length < 8) throw new HttpError(400, 'Nhập yêu cầu thay đổi cụ thể hơn');
    if (!aiOn()) throw new HttpError(409, 'Yêu cầu bằng lời cần khóa AI (Cài đặt AI). Không có AI: dán bảng hoặc tải file Excel.');
    const { rows: majors } = await db.query('SELECT code, name, faculty, levels, state_support, enterprise_support, support_levels, is_active FROM majors ORDER BY faculty, name');
    const faculties = [...new Set(majors.map((m) => m.faculty))];
    const schema = Object.fromEntries(KIND_KEYS.map((k) => [k, Object.fromEntries(Object.entries(KINDS[k].fields).map(([f, [l]]) => [f, l]))]));
    const res = await llm.generate({
      task: 'ANALYTICS', json: true, maxTokens: 2500, temperature: 0, timeoutMs: 60_000,
      system: 'Bạn chuyển yêu cầu sửa dữ liệu tuyển sinh của cán bộ thành các dòng thay đổi để cán bộ duyệt. Trả JSON {"kind": "MAJOR"|"FEE"|"FAQ", "rows": [{trường: giá trị chữ}], "note": "giải thích ngắn"}. Với ngành học LUÔN ghi "code" của ngành có sẵn (lấy đúng từ danh sách) và chỉ các trường cần đổi; ngành mới thì để code trống và ghi name. Hệ ghi bằng viết tắt (TC, CĐ, Hệ 9+, SC, CĐLT, THN). Không bịa số liệu không có trong yêu cầu.',
      prompt: `Trường theo loại: ${JSON.stringify(schema)}\nHệ: ${LEVEL_LIST.map((l) => `${l.abbr}=${l.shortName}`).join(', ')}\nKhoa hiện có: ${faculties.join('; ')}\nNgành hiện có (mã|tên|khoa|hệ): ${majors.map((m) => `${m.code}|${m.name}|${m.faculty}|${m.levels.map(levelAbbr).join(',')}`).join('\n')}\n\nYêu cầu: ${instruction}`,
    });
    let j;
    try { j = JSON.parse(String(res.text).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { throw new HttpError(502, 'AI trả kết quả không đọc được, hãy viết lại yêu cầu rõ hơn'); }
    const kind = KINDS[j.kind] ? j.kind : 'MAJOR';
    const rows = (Array.isArray(j.rows) ? j.rows : []).slice(0, 200);
    if (!rows.length) throw new HttpError(422, `AI không tìm ra thay đổi nào${j.note ? `: ${String(j.note).slice(0, 200)}` : ''}`);
    const fields = Object.keys(KINDS[kind].fields).filter((f) => rows.some((r) => r[f] !== undefined && r[f] !== null && r[f] !== ''));
    const grid = [fields.map((f) => KINDS[kind].fields[f][0]), ...rows.map((r) => fields.map((f) => (Array.isArray(r[f]) ? r[f].join(', ') : clean(r[f]))))];
    const mapping = Object.fromEntries(fields.map((f, i) => [i, f]));
    const warnings = [`Yêu cầu: "${instruction.slice(0, 300)}"`, ...(j.note ? [`AI: ${String(j.note).slice(0, 300)}`] : [])];
    return saveBatch({ title: `Yêu cầu: ${instruction.slice(0, 80)}`, source: 'COMMAND', sheets: [{ name: 'Thay đổi theo yêu cầu', grid }], actor,
      tables: [{ kind, headerRow: 0, mapping, globals: {}, confidence: 0.8, mapper: 'AI' }], warnings });
  }

  async function saveBatch({ title, source, sheets, actor, tables = null, warnings = [] }) {
    const usable = sheets.filter((s) => s.grid.length >= 1);
    if (!usable.length) throw new HttpError(400, 'File không có dữ liệu');
    if (usable.some((s) => s.grid.length > MAX_ROWS + 10)) throw new HttpError(400, `Mỗi bảng tối đa ${MAX_ROWS} dòng – chia nhỏ file`);
    const w = [...warnings];
    const cfg = tables || [];
    if (!tables) for (const s of usable) cfg.push({ ...(await detectSheet(s, w)), globals: {} });
    const { rows } = await db.query(
      `INSERT INTO import_batches (title, source, sheets, tables, warnings, created_by) VALUES (?, ?, ?::jsonb, ?::jsonb, ?::jsonb, ?) RETURNING id`,
      [title, source, JSON.stringify(usable), JSON.stringify(cfg), JSON.stringify(w), actor.id],
    );
    await auditRepository.insert(db, { actorId: actor.id, action: 'IMPORT_CREATE', targetType: 'IMPORT', targetId: rows[0].id, payload: { title, source, sheets: usable.map((s) => ({ name: s.name, rows: s.grid.length })) } });
    return get(rows[0].id, { actor });
  }

  // ----- Dữ liệu hiện có để so -----
  async function loadContext() {
    const [{ rows: majors }, { rows: fees }, { rows: faqs }] = await Promise.all([
      db.query(`SELECT code, occupation_code, name, faculty, levels, tuition_per_month_min, tuition_per_month_max, state_support, enterprise_support,
                       duration, is_active, description, internal_note FROM majors`),
      db.query('SELECT id, major_code, level, kind, title, amount, amount_text, condition, in_tuition, note FROM enrollment_fee_items WHERE admission_year = ?', [year()]),
      db.query("SELECT id, question, answer, topic, status FROM faq_entries WHERE status <> 'ARCHIVED'"),
    ]);
    const byCode = new Map(majors.map((m) => [m.code, m]));
    const byName = new Map(); for (const m of majors) byName.set(norm(m.name), m);
    const faculties = [...new Set(majors.map((m) => m.faculty))];
    return { majors, byCode, byName, faculties, fees, faqs, faqByQ: new Map(faqs.map((f) => [norm(f.question), f])) };
  }
  function findMajor(ctx, raw) {
    const s = clean(raw);
    if (!s) return null;
    if (ctx.byCode.has(s)) return ctx.byCode.get(s);
    const occ = ctx.majors.find((m) => m.occupation_code === s);
    if (occ) return occ;
    const n = norm(s);
    if (ctx.byName.has(n)) return ctx.byName.get(n);
    const starts = ctx.majors.filter((m) => norm(m.name).startsWith(n) || n.startsWith(norm(m.name).split(' (')[0]));
    return starts.length === 1 ? starts[0] : null;
  }
  function findFaculty(ctx, raw) {
    const n = norm(raw);
    if (!n) return null;
    const exact = ctx.faculties.find((f) => norm(f) === n || norm(f).replace(/^khoa /, '') === n.replace(/^khoa /, ''));
    if (exact) return { value: exact };
    const near = ctx.faculties.filter((f) => norm(f).includes(n.replace(/^khoa /, '')) || n.includes(norm(f)));
    if (near.length === 1) return { value: near[0], guess: near[0] !== clean(raw) };
    return { value: clean(raw).replace(/^khoa\s+/i, ''), isNew: true };
  }

  // ----- Một dòng -> giá trị chuẩn + so sánh -----
  function rowValues(table, grid, ri, state) {
    const raw = {};
    for (const [ci, f] of Object.entries(table.mapping || {})) if (f) raw[f] = clean(grid[ri]?.[Number(ci)]);
    for (const [f, val] of Object.entries(table.globals || {})) if (clean(val) && !clean(raw[f])) raw[f] = clean(val);
    Object.assign(raw, state?.edits || {});
    return raw;
  }

  function evalMajor(raw, ctx) {
    const out = { fields: [], errors: [], notes: [], values: {} };
    const add = (key, label, value, extra = {}) => out.fields.push({ key, label, value, ...extra });
    const name = clean(raw.name);
    let code = clean(raw.code);
    const occ = clean(raw.occupationCode);
    let cur = code ? ctx.byCode.get(code) || ctx.majors.find((m) => m.occupation_code === code) : null;
    if (!cur && !code && name) cur = findMajor(ctx, name);
    if (!cur && !code && occ) cur = ctx.byCode.get(occ) || ctx.majors.find((m) => m.occupation_code === occ) || null;
    let codeGuess = false;
    if (cur) code = cur.code;
    else if (!code) {
      if (occ && MAJOR_CODE.test(occ)) code = occ;
      else if (name) { code = slugCode(name); codeGuess = true; out.notes.push(`Mã ngành tự sinh: ${code}`, 'Mã tự sinh từ tên ngành – sửa nếu Trường có mã riêng'); }
    }
    if (code && !MAJOR_CODE.test(code)) out.errors.push(`Mã ngành "${code}" chỉ gồm chữ, số, dấu chấm, gạch (2–30 ký tự)`);
    if (!cur && !name) out.errors.push('Thiếu tên ngành');
    out.values.code = code; out.cur = cur;
    out.title = `${code || '?'} – ${name || cur?.name || ''}`;
    add('code', 'Mã ngành', code, { guess: codeGuess });
    const cmp = (key, label, newVal, oldVal, show = (x) => x ?? '', extra = {}) => {
      const changed = cur && JSON.stringify(newVal ?? null) !== JSON.stringify(oldVal ?? null);
      add(key, label, show(newVal), { ...(changed ? { old: show(oldVal) || '(trống)' } : {}), ...extra });
      return changed;
    };
    if (name) { out.values.name = name; cmp('name', 'Tên ngành', name, cur?.name); }
    if (raw.faculty) {
      const f = findFaculty(ctx, raw.faculty);
      out.values.faculty = f.value;
      cmp('faculty', 'Khoa', f.value, cur?.faculty, undefined, { guess: f.guess });
      if (f.isNew) out.notes.push(`Khoa mới: "${f.value}" (chưa có ngành nào thuộc khoa này)`);
    } else if (!cur) out.errors.push('Thiếu khoa');
    if (raw.levels) {
      const lv = parseLevels(raw.levels);
      if (lv.error) out.errors.push(lv.error);
      if (!lv.values.length && !lv.error) out.errors.push('Hệ tuyển sinh trống');
      out.values.levels = lv.values;
      const show = (a) => (a || []).map(levelAbbr).join(', ');
      cmp('levels', 'Hệ tuyển sinh', lv.values, cur ? [...cur.levels] : null, show, lv.error ? { error: lv.error } : {});
    }
    if (raw.tuition) {
      const t = parseMoney(raw.tuition);
      if (t.error) { out.errors.push(t.error); add('tuition', 'Học phí/tháng', raw.tuition, { error: t.error }); } else if (t.values.length) {
        const lo = Math.min(...t.values); const hi = Math.max(...t.values);
        out.values.tuitionMin = lo; out.values.tuitionMax = hi;
        cmp('tuitionMin', 'Học phí/tháng thấp nhất', lo, cur?.tuition_per_month_min, money, { guess: t.guess });
        cmp('tuitionMax', 'Học phí/tháng cao nhất', hi, cur?.tuition_per_month_max, money, { guess: t.guess });
      }
    }
    for (const [k, col, label] of [['stateSupport', 'state_support', 'Nhà nước hỗ trợ (%)'], ['enterpriseSupport', 'enterprise_support', 'Doanh nghiệp hỗ trợ (%)']]) {
      if (raw[k] === undefined || raw[k] === '') continue;
      const p = parsePercent(raw[k]);
      if (p.error) { out.errors.push(`${label}: ${p.error}`); add(k, label, raw[k], { error: p.error }); continue; }
      out.values[k] = p.value;
      cmp(k, label, p.value, cur?.[col], undefined, { guess: p.guess });
    }
    const pct = (s) => { const m = /^(\d{1,3})%$/.exec(s || ''); return m ? Number(m[1]) : 0; };
    if (pct(out.values.stateSupport ?? cur?.state_support) + pct(out.values.enterpriseSupport ?? cur?.enterprise_support) > 100) out.errors.push('Tổng hỗ trợ Nhà nước + Doanh nghiệp vượt quá 100%');
    if (occ) { out.values.occupationCode = occ; cmp('occupationCode', 'Mã nghề', occ, cur?.occupation_code); }
    if (raw.duration) { out.values.duration = clean(raw.duration).slice(0, 150); cmp('duration', 'Thời gian học', out.values.duration, cur?.duration); }
    if (raw.isActive) {
      const b = parseBool(raw.isActive);
      if (b.error) { out.errors.push(`Đang tuyển: ${b.error}`); } else if (b.value !== null) { out.values.isActive = b.value; cmp('isActive', 'Đang tuyển', b.value, cur?.is_active, (x) => (x === true ? 'Có' : x === false ? 'Không' : '')); }
    }
    if (raw.description) { out.values.description = clean(raw.description).slice(0, 3000); cmp('description', 'Giới thiệu', out.values.description, cur?.description, (x) => (x || '').slice(0, 120)); }
    if (raw.internalNote) { out.values.internalNote = clean(raw.internalNote).slice(0, 1000); cmp('internalNote', 'Ghi chú nội bộ', out.values.internalNote, cur?.internal_note); }
    if (cur) out.notes.unshift(`Khớp: ${cur.name}`);
    out.action = out.errors.length ? 'ERROR' : !cur ? 'CREATE' : out.fields.some((f) => f.old !== undefined) ? 'UPDATE' : 'SAME';
    return out;
  }

  function feeKind(raw) {
    const n = norm(raw);
    if (!n) return { value: 'FEE', guess: true };
    for (const [k, label] of Object.entries(FEE_KINDS)) if (norm(label) === n || norm(k) === n) return { value: k };
    if (/hoc bong/.test(n)) return { value: 'SCHOLARSHIP' };
    if (/mien|giam/.test(n)) return { value: 'DISCOUNT' };
    if (/thu ho|chi ho/.test(n)) return { value: 'COLLECT' };
    if (/hoc phi/.test(n)) return { value: 'TUITION' };
    if (/khoan thu|phi|thu khac|dong phuc|bao hiem/.test(n)) return { value: 'FEE' };
    return { value: 'FEE', guess: true };
  }
  function evalFee(raw, ctx) {
    const out = { fields: [], errors: [], notes: [], values: {} };
    const add = (key, label, value, extra = {}) => out.fields.push({ key, label, value, ...extra });
    const title = clean(raw.title).slice(0, 200);
    if (!title) out.errors.push('Thiếu tên khoản');
    const k = feeKind(raw.kind);
    out.values.kind = k.value;
    add('kind', 'Loại khoản', FEE_KINDS[k.value], { guess: k.guess && Boolean(raw.kind) });
    if (k.guess && raw.kind) out.notes.push(`Không rõ loại "${raw.kind}" – xếp vào Khoản thu khác`);
    add('title', 'Tên khoản', title);
    out.values.title = title;
    let major = null;
    if (raw.major) {
      major = findMajor(ctx, raw.major);
      if (!major) out.errors.push(`Không tìm thấy ngành "${raw.major}"`);
      else add('major', 'Ngành', major.name, { guess: norm(major.name) !== norm(raw.major) && major.code !== clean(raw.major) });
    }
    out.values.majorCode = major?.code || null;
    if (raw.level) {
      const lv = parseLevels(raw.level);
      if (lv.error || lv.values.length !== 1) out.errors.push(lv.error || 'Mỗi khoản chỉ một hệ (để trống = mọi hệ)');
      out.values.level = lv.values[0] || null;
      add('level', 'Hệ', levelAbbr(out.values.level || ''), lv.error ? { error: lv.error } : {});
    } else out.values.level = null;
    if (raw.amount) {
      const t = parseMoney(raw.amount);
      if (t.error || !t.values.length) {
        if (/%/.test(raw.amount) || /hoc phi|mien/.test(norm(raw.amount))) { out.values.amountText = clean(raw.amount).slice(0, 100); add('amountText', 'Mức', out.values.amountText); } else { out.errors.push(t.error); add('amount', 'Số tiền (đ)', `"${raw.amount}" không đọc được thành số tiền`, { error: t.error }); }
      } else { out.values.amount = t.values[0]; if (t.values.length > 1) out.notes.push('Có khoảng tiền – lấy mức đầu'); }
    }
    if (raw.amountText) out.values.amountText = clean(raw.amountText).slice(0, 100);
    if (raw.condition) out.values.condition = clean(raw.condition).slice(0, 500);
    if (raw.note) out.values.note = clean(raw.note).slice(0, 500);
    if (raw.inTuition) { const b = parseBool(raw.inTuition); if (b.value !== null) out.values.inTuition = b.value; }
    const cur = ctx.fees.find((f) => f.kind === out.values.kind && norm(f.title) === norm(title) && (f.major_code || null) === out.values.majorCode && (f.level || null) === out.values.level);
    out.cur = cur || null;
    const cmp = (key, label, nv, ov, show = (x) => x ?? '') => {
      if (nv === undefined) return;
      const changed = cur && JSON.stringify(nv ?? null) !== JSON.stringify(ov ?? null);
      add(key, label, show(nv), changed ? { old: show(ov) || '(trống)' } : {});
    };
    if (out.values.amount !== undefined) cmp('amount', 'Số tiền (đ)', out.values.amount, cur?.amount, money);
    if (out.values.condition !== undefined) cmp('condition', 'Điều kiện áp dụng', out.values.condition, cur?.condition);
    if (out.values.note !== undefined) cmp('note', 'Ghi chú', out.values.note, cur?.note);
    if (out.values.inTuition !== undefined) cmp('inTuition', 'Đã gồm trong học phí', out.values.inTuition, cur?.in_tuition, (x) => (x ? 'Có' : 'Không'));
    if (!cur && out.values.amount === undefined && !out.values.amountText && !['SCHOLARSHIP', 'DISCOUNT'].includes(out.values.kind) && !out.errors.length) out.errors.push('Thiếu số tiền hoặc mức bằng chữ');
    out.title = title || '(chưa có tên khoản)';
    if (cur) out.notes.unshift(`Khớp khoản đã có #${cur.id}`);
    out.action = out.errors.length ? 'ERROR' : !cur ? 'CREATE' : out.fields.some((f) => f.old !== undefined) ? 'UPDATE' : 'SAME';
    return out;
  }
  function evalFaq(raw, ctx) {
    const out = { fields: [], errors: [], notes: [], values: {} };
    const q = clean(raw.question).slice(0, 500);
    const a = String(raw.answer ?? '').trim().slice(0, 4000);
    if (!q) out.errors.push('Thiếu câu hỏi');
    const cur = q ? ctx.faqByQ.get(norm(q)) : null;
    out.cur = cur || null;
    if (!cur && !a) out.errors.push('Thiếu câu trả lời');
    out.values.question = q;
    out.fields.push({ key: 'question', label: 'Câu hỏi', value: q });
    if (a) { out.values.answer = a; out.fields.push({ key: 'answer', label: 'Trả lời', value: a.slice(0, 200), ...(cur && cur.answer !== a ? { old: cur.answer.slice(0, 120) } : {}) }); }
    if (raw.topic) {
      const n = norm(raw.topic);
      const t = Object.entries(TOPICS).find(([k, l]) => norm(l) === n || norm(k) === n || norm(l).includes(n));
      out.values.topic = t ? t[0] : 'KHAC';
      out.fields.push({ key: 'topic', label: 'Chủ đề', value: TOPICS[out.values.topic], guess: !t });
    }
    out.notes.push(cur ? `Khớp câu hỏi đã có (${cur.status === 'APPROVED' ? 'đã duyệt – sửa sẽ chờ duyệt lại' : 'nháp'})` : 'Câu hỏi mới lưu dạng nháp, chờ Lãnh đạo/Phòng TS duyệt');
    out.title = q || '(chưa có câu hỏi)';
    out.action = out.errors.length ? 'ERROR' : !cur ? 'CREATE' : (a && cur.answer !== a) || (out.values.topic && out.values.topic !== cur.topic) ? 'UPDATE' : 'SAME';
    return out;
  }
  const EVAL = { MAJOR: evalMajor, FEE: evalFee, FAQ: evalFaq };

  function buildRows(batch, ctx) {
    const rows = [];
    batch.tables.forEach((table, ti) => {
      const sheet = batch.sheets[ti];
      if (!sheet || !KINDS[table.kind] || table.skip) return;
      for (let ri = table.headerRow + 1; ri < sheet.grid.length; ri += 1) {
        if (!sheet.grid[ri].some((x) => x)) continue;
        const key = `${ti}:${ri}`;
        const st = batch.row_state[key] || {};
        const raw = rowValues(table, sheet.grid, ri, st);
        if (!Object.values(raw).some((x) => clean(x))) continue;
        const r = EVAL[table.kind](raw, ctx);
        const guessed = r.fields.some((f) => f.guess);
        const applied = Boolean(st.appliedAt);
        const valid = r.action === 'CREATE' || r.action === 'UPDATE';
        rows.push({
          key, table: ti, sheet: sheet.name, rowNo: ri + 1, kind: table.kind, kindLabel: KINDS[table.kind].label.split(' (')[0],
          title: r.title, action: applied ? 'APPLIED' : r.action, plannedAction: r.action, fields: r.fields, errors: r.errors, notes: r.notes,
          review: guessed, edited: Boolean(st.edits && Object.keys(st.edits).length), raw,
          selected: !applied && valid && (st.selected ?? true), applied, appliedResult: st.result || null, values: r.values,
        });
      }
    });
    return rows;
  }

  async function loadBatch(id, c = db, lock = false) {
    const { rows } = await c.query(`SELECT b.*, s.full_name AS created_by_name FROM import_batches b LEFT JOIN staff s ON s.id = b.created_by WHERE b.id = ?${lock ? ' FOR UPDATE OF b' : ''}`, [id]);
    if (!rows[0]) throw new HttpError(404, 'Không tìm thấy lô nhập liệu');
    return rows[0];
  }

  function summary(rows) {
    const n = (f) => rows.filter(f).length;
    return {
      total: rows.length, CREATE: n((r) => r.action === 'CREATE'), UPDATE: n((r) => r.action === 'UPDATE'), REVIEW: n((r) => r.review && !r.applied),
      ERROR: n((r) => r.action === 'ERROR'), SAME: n((r) => r.action === 'SAME'), APPLIED: n((r) => r.applied),
      selected: n((r) => r.selected), selectedCreate: n((r) => r.selected && r.action === 'CREATE'), selectedUpdate: n((r) => r.selected && r.action === 'UPDATE'),
    };
  }

  async function get(id) {
    const batch = await loadBatch(id);
    const ctx = await loadContext();
    const rows = buildRows(batch, ctx);
    return {
      batch: {
        id: Number(batch.id), title: batch.title, source: batch.source, status: batch.status, createdAt: batch.created_at, createdByName: batch.created_by_name,
        appliedAt: batch.applied_at, warnings: batch.warnings,
        tables: batch.tables.map((t, i) => ({ ...t, sheet: batch.sheets[i]?.name, grid: (batch.sheets[i]?.grid || []).slice(0, 60), rowCount: batch.sheets[i]?.grid.length || 0 })),
      },
      rows: rows.map(({ values, ...r }) => r), summary: summary(rows),
      kinds: Object.fromEntries(KIND_KEYS.map((k) => [k, { label: KINDS[k].label, fields: Object.fromEntries(Object.entries(KINDS[k].fields).map(([f, [l]]) => [f, l])), required: KINDS[k].required }])),
      aiAvailable: aiOn(),
    };
  }

  async function list({ limit = 50 } = {}) {
    const { rows } = await db.query(
      `SELECT b.id, b.title, b.source, b.status, b.created_at, b.applied_at, b.applied_count, s.full_name AS created_by_name,
              (SELECT COALESCE(SUM(jsonb_array_length(x -> 'grid')), 0) FROM jsonb_array_elements(b.sheets) x)::int AS row_count
         FROM import_batches b LEFT JOIN staff s ON s.id = b.created_by
        WHERE b.status <> 'DISCARDED' ORDER BY b.created_at DESC LIMIT ?`, [limit],
    );
    return rows;
  }

  async function mutate(id, actor, fn) {
    await db.withTransaction(async (c) => {
      const b = await loadBatch(id, c, true);
      if (b.status === 'DISCARDED') throw new HttpError(409, 'Lô đã xóa');
      await fn(b, c);
      await c.query('UPDATE import_batches SET tables = ?::jsonb, row_state = ?::jsonb, updated_at = now() WHERE id = ?', [JSON.stringify(b.tables), JSON.stringify(b.row_state), id]);
    });
    return get(id, { actor });
  }

  /** Đổi cách ghép cột của một bảng: loại bảng, dòng tiêu đề, cột -> trường, giá trị chung. */
  function setTable(id, ti, body, { actor }) {
    return mutate(id, actor, (b) => {
      const t = b.tables[ti];
      if (!t) throw new HttpError(404, 'Không có bảng này');
      const grid = b.sheets[ti].grid;
      if (body.kind !== undefined) {
        if (body.kind === 'SKIP') t.skip = true; else if (KINDS[body.kind]) { if (t.kind !== body.kind) { t.mapping = {}; t.globals = {}; } t.kind = body.kind; t.skip = false; } else throw new HttpError(400, 'Loại bảng không hợp lệ');
      }
      if (body.headerRow !== undefined) {
        const h = Number(body.headerRow);
        if (!Number.isInteger(h) || h < 0 || h >= grid.length) throw new HttpError(400, 'Dòng tiêu đề không hợp lệ');
        t.headerRow = h;
      }
      if (body.mapping && typeof body.mapping === 'object') {
        const fields = KINDS[t.kind].fields; const used = new Set(); const m = {};
        for (const [ci, f] of Object.entries(body.mapping)) {
          if (!f) continue;
          if (!fields[f]) throw new HttpError(400, `Trường "${f}" không thuộc bảng ${KINDS[t.kind].label}`);
          if (used.has(f)) throw new HttpError(400, `Trường "${fields[f][0]}" đang ghép cho 2 cột`);
          used.add(f); m[Number(ci)] = f;
        }
        t.mapping = m;
      }
      if (body.globals && typeof body.globals === 'object') {
        t.globals = Object.fromEntries(Object.entries(body.globals).filter(([f, val]) => KINDS[t.kind].fields[f] && clean(val)).map(([f, val]) => [f, clean(val).slice(0, 500)]));
      }
      t.mapper = 'MANUAL'; t.confidence = 1;
    });
  }
  function setRows(id, { keys = [], selected, edits, key }, { actor }) {
    return mutate(id, actor, (b) => {
      if (key && edits && typeof edits === 'object') {
        const st = b.row_state[key] || (b.row_state[key] = {});
        st.edits = Object.fromEntries(Object.entries(edits).map(([f, val]) => [f, String(val ?? '').slice(0, 4000)]));
      }
      if (typeof selected === 'boolean') for (const k of keys.slice(0, 5000)) { const st = b.row_state[k] || (b.row_state[k] = {}); st.selected = selected; }
    });
  }
  async function discard(id, { actor }) {
    await db.query("UPDATE import_batches SET status = 'DISCARDED', updated_at = now() WHERE id = ?", [id]);
    await auditRepository.insert(db, { actorId: actor.id, action: 'IMPORT_DISCARD', targetType: 'IMPORT', targetId: id });
    return { ok: true };
  }

  // ----- Nạp -----
  async function applyMajor(v, cur, { actor, ip, batchId }) {
    return db.withTransaction(async (c) => {
      const code = v.code;
      const set = {};
      if (v.name) set.name = v.name;
      if (v.faculty) set.faculty = v.faculty;
      if (v.stateSupport !== undefined) set.state_support = v.stateSupport;
      if (v.enterpriseSupport !== undefined) set.enterprise_support = v.enterpriseSupport;
      if (v.occupationCode) set.occupation_code = v.occupationCode;
      if (v.isActive !== undefined) set.is_active = v.isActive;
      if (v.description) set.description = v.description;
      if (v.internalNote) set.internal_note = v.internalNote;
      if (v.levels) set.levels = v.levels;
      const before = cur ? await majorRepository.findByCodeForUpdate(c, code) : null;
      if (!before) {
        const created = await majorRepository.insert(c, { ...set, code, occupation_code: set.occupation_code || code, levels: set.levels || [], admission_year: year(), profile_is_sample: false });
        if (!created) throw new HttpError(409, `Mã ngành ${code} đã có`);
      } else {
        await majorRepository.update(c, code, set);
        if (v.levels) await c.query('DELETE FROM major_programs WHERE major_code = ? AND NOT (level = ANY(?::text[]))', [code, v.levels]);
      }
      await majorProgramRepository.backfillMissing(c);
      if (v.tuitionMin !== undefined) {
        await c.query("UPDATE major_programs SET tuition_min = ?, tuition_max = ? WHERE major_code = ? AND level <> 'HE_9_PLUS'", [v.tuitionMin, v.tuitionMax, code]);
      }
      if (v.duration) await c.query('UPDATE major_programs SET duration = ? WHERE major_code = ?', [v.duration, code]);
      await majorProgramRepository.syncMajorSummary(c, code);
      await auditRepository.insert(c, { actorId: actor.id, action: before ? 'MAJOR_UPDATE' : 'MAJOR_CREATE', targetType: 'MAJOR', targetId: code, ip, payload: { via: 'IMPORT', batchId, fields: Object.keys(set).concat(v.tuitionMin !== undefined ? ['tuition'] : [], v.duration ? ['duration'] : []) } });
      return before ? 'Đã cập nhật ngành' : 'Đã thêm ngành';
    });
  }
  async function applyFee(v, cur, { actor, ip }) {
    const body = { kind: v.kind, title: v.title, majorCode: v.majorCode, level: v.level };
    for (const k of ['amount', 'amountText', 'condition', 'note', 'inTuition']) if (v[k] !== undefined) body[k] = v[k];
    if (cur) { await feeService.update(Number(cur.id), body, { actor, ip }); return 'Đã cập nhật khoản'; }
    await feeService.create(body, { actor, ip });
    return 'Đã thêm khoản';
  }
  async function applyFaq(v, cur, { actor, ip }) {
    if (cur) { await faqService.update(Number(cur.id), { answer: v.answer, topic: v.topic, actor, ip }); return 'Đã cập nhật (chờ duyệt)'; }
    await faqService.create({ question: v.question, answer: v.answer, topic: v.topic || 'KHAC', actor, ip });
    return 'Đã thêm hỏi đáp nháp (chờ duyệt)';
  }
  const APPLY = { MAJOR: applyMajor, FEE: applyFee, FAQ: applyFaq };

  async function apply(id, { actor, ip, can }) {
    const batch = await loadBatch(id);
    if (batch.status === 'DISCARDED') throw new HttpError(409, 'Lô đã xóa');
    const ctx = await loadContext();
    const rows = buildRows(batch, ctx).filter((r) => r.selected && (r.action === 'CREATE' || r.action === 'UPDATE'));
    if (!rows.length) throw new HttpError(400, 'Chưa chọn dòng hợp lệ nào để nạp');
    for (const kind of new Set(rows.map((r) => r.kind))) if (!can(KINDS[kind].perm)) throw new HttpError(403, `Bạn không có quyền sửa ${KINDS[kind].label}`);
    const results = { ok: 0, failed: 0, errors: [] };
    const state = {};
    for (const r of rows) {
      // Tính lại ngay trước khi ghi (dữ liệu có thể vừa đổi) – dùng ngữ cảnh mới nhất sau mỗi dòng ngành để mã tự sinh không trùng.
      const fresh = EVAL[r.kind](r.raw, r.kind === 'MAJOR' ? await loadContext() : ctx);
      try {
        if (fresh.action === 'ERROR') throw new HttpError(400, fresh.errors.join('; '));
        if (fresh.action === 'SAME') { state[r.key] = { appliedAt: new Date().toISOString(), result: 'Không đổi' }; continue; }
        const msg = await APPLY[r.kind](fresh.values, fresh.cur, { actor, ip, batchId: Number(id) });
        state[r.key] = { appliedAt: new Date().toISOString(), result: msg };
        results.ok += 1;
      } catch (err) {
        results.failed += 1;
        results.errors.push({ key: r.key, rowNo: r.rowNo, sheet: r.sheet, message: err.message });
        state[r.key] = { error: err.message };
      }
    }
    await db.withTransaction(async (c) => {
      const b = await loadBatch(id, c, true);
      for (const [k, s] of Object.entries(state)) b.row_state[k] = { ...(b.row_state[k] || {}), ...s, ...(s.appliedAt ? { selected: false } : {}) };
      const total = buildRows(b, ctx).length;
      const applied = Object.values(b.row_state).filter((s) => s.appliedAt).length;
      await c.query(`UPDATE import_batches SET row_state = ?::jsonb, status = ?, applied_count = ?, applied_at = now(), updated_at = now() WHERE id = ?`,
        [JSON.stringify(b.row_state), applied >= total ? 'APPLIED' : 'PARTIAL', applied, id]);
      await auditRepository.insert(c, { actorId: actor.id, action: 'IMPORT_APPLY', targetType: 'IMPORT', targetId: id, ip, payload: { ok: results.ok, failed: results.failed } });
    });
    broadcast('CATALOG_UPDATED', { type: 'IMPORT', id: Number(id) });
    return { ...results, ...(await get(id, { actor })) };
  }

  return { createFromFile, createFromPaste, createFromCommand, get, list, setTable, setRows, discard, apply, KINDS };
}

module.exports = { createImportService, parseMoney, parsePercent, parseLevels, parseBool, detectTable, parseDelimited, matchField, slugCode, norm, KINDS };
