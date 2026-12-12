'use strict';
/**
 * Dựng tham số mẫu tin Zalo (ZNS) từ cấu hình JSON dạng {"customer_name":"{name}",...}: thay {biến} bằng giá trị thật,
 * cắt mỗi giá trị ≤ 100 ký tự (giới hạn của Zalo). JSON hỏng -> {} (Zalo sẽ báo thiếu tham số, ghi vào nhật ký tin).
 */
const fill = (tpl, vars) => String(tpl ?? '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m));

function templateData(json, vars) {
  let map = {};
  try { map = JSON.parse(json || '{}'); } catch { map = {}; }
  if (!map || typeof map !== 'object' || Array.isArray(map)) map = {};
  return Object.fromEntries(Object.entries(map).map(([k, v]) => [k, fill(v, vars).slice(0, 100)]));
}

module.exports = { fill, templateData };
