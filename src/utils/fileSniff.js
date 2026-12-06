'use strict';
/**
 * Kiểm tra NỘI DUNG tệp khớp đuôi tên (magic bytes) trước khi lưu: chặn tệp đổi đuôi
 * (vd. file .exe/.html đổi thành .pdf) lọt vào kho tài liệu.
 */
const SIG = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  // DOCX/XLSX là gói ZIP: "PK\x03\x04" và phải chứa thư mục word/ hoặc xl/
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': (b) => isZip(b) && b.includes('word/'),
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': (b) => isZip(b) && b.includes('xl/'),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  'text/plain': isText, 'text/markdown': isText, 'text/csv': isText,
};

function isZip(b) { return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04; }

/** Văn bản thuần: UTF-8 hợp lệ (cho phép BOM), không có byte NUL, không bắt đầu bằng mã HTML/script. */
function isText(b) {
  if (b.includes(0)) return false;
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return false; }
  return !/^\s*(<!doctype|<html|<script|<\?php)/i.test(s.replace(/^﻿/, ''));
}

/** true nếu nội dung đúng định dạng của mime (đã xác định theo đuôi tên). */
function contentMatches(mime, buf) {
  const check = SIG[mime];
  return Boolean(check && buf && buf.length > 3 && check(buf));
}

module.exports = { contentMatches };
