'use strict';
/**
 * Ngữ cảnh theo từng yêu cầu (AsyncLocalStorage): hiện giữ "nguồn" thí sinh biết tới trang
 * (gửi kèm header X-HHT-Source từ trình duyệt, vd. "facebook|/nganh-chi-tiet.html") để các bảng
 * đăng ký / đặt lịch / câu hỏi chờ cán bộ lưu lại mà không phải truyền qua từng hàm.
 */
const { AsyncLocalStorage } = require('node:async_hooks');

const store = new AsyncLocalStorage();
const SOURCE_RE = /^[a-z0-9._-]{1,40}$/;
const PATH_RE = /^\/[A-Za-z0-9._\-/]{0,79}$/;

/** "facebook|/nganh.html" -> { source: 'facebook', landingPage: '/nganh.html' }; giá trị lạ bị bỏ. */
function parseSource(raw) {
  let text = String(raw || '').slice(0, 200);
  try { text = decodeURIComponent(text); } catch { /* giữ nguyên */ } // trình duyệt gửi dạng encodeURI ("|" -> %7C)
  const [src, page] = text.split('|');
  const source = String(src || '').trim().toLowerCase();
  return { source: SOURCE_RE.test(source) ? source : null, landingPage: PATH_RE.test(page || '') ? page : null };
}

function middleware(req, _res, next) {
  store.run(parseSource(req.get('x-hht-source')), next);
}
const current = () => store.getStore() || { source: null, landingPage: null };

module.exports = { middleware, current, parseSource };
