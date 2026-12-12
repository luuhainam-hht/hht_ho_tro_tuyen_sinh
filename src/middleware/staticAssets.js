'use strict';
/**
 * Phục vụ HTML / CSS / JS của frontend với 3 việc mà express.static không làm:
 *   1. Nén gọn (minify) CSS, JS bằng esbuild – giữ trong bộ nhớ, không đụng file gốc.
 *   2. Tự đánh phiên bản: mọi "?v=..." trong HTML được thay bằng mã băm nội dung thật của file
 *      -> không còn phải tăng tay "?v=20261205a", và không bao giờ có trang nào kẹt CSS/JS cũ.
 *   3. Cache đúng mức: HTML luôn hỏi lại máy chủ (no-cache); CSS/JS gọi đúng mã băm được trình duyệt
 *      giữ 1 năm (immutable); gọi sai/không có mã băm thì no-cache để không bao giờ dùng nhầm bản cũ.
 * Nén: tệp tĩnh được nén sẵn brotli/gzip 1 lần và giữ trong bộ nhớ (middleware compression thấy Content-Encoding thì bỏ qua);
 * phản hồi API vẫn do middleware compression nén.
 * Môi trường dev: kiểm tra mtime mỗi lần gọi để sửa file là thấy ngay; production: đọc 1 lần rồi giữ.
 * Tệp khác (ảnh, phông, sw.js, manifest) để express.static phục vụ như cũ.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

let esbuild = null;
try { esbuild = require('esbuild'); } catch { /* không có esbuild: phục vụ bản gốc, không nén gọn */ }

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const ONE_YEAR = 'public, max-age=31536000, immutable';
// Tham chiếu tài nguyên cùng trang: "/css/app.css?v=xxx" hoặc "/js/pages/home.js?v=xxx" (trong src/href).
const ASSET_REF = /((?:href|src)=["'])(\/(?:css|js)\/[A-Za-z0-9_./-]+\.(?:css|js))\?v=[^"'&]*/g;

function createStaticAssets(publicDir, { production = false, minify = true, logger = console, decorateHtml = null } = {}) {
  const root = path.resolve(publicDir);
  const cache = new Map(); // đường dẫn tuyệt đối -> { mtimeMs, body, etag, hash }

  function resolveFile(urlPath) {
    let p;
    try { p = decodeURIComponent(urlPath); } catch { return null; }
    if (p.includes('\0')) return null;
    if (p.endsWith('/')) p += 'index.html';
    let abs = path.resolve(root, `.${path.posix.normalize(p)}`);
    if (abs !== root && !abs.startsWith(root + path.sep)) return null; // chặn ../ ra ngoài thư mục public
    let ext = path.extname(abs).toLowerCase();
    if (!ext) { abs += '.html'; ext = '.html'; } // /dat-lich -> dat-lich.html (giống extensions: ['html'])
    if (!TYPES[ext]) return null;
    return { abs, ext };
  }

  function statFile(abs) {
    try { const st = fs.statSync(abs); return st.isFile() ? st : null; } catch { return null; }
  }

  function transform(abs, ext, src) {
    if (!minify || !esbuild || ext === '.html' || /\.min\.js$/.test(abs)) return src;
    try {
      // Script thường (không phải module): esbuild ở chế độ transform không đổi tên biến cấp cao nhất,
      // nên các hàm/biến toàn cục mà file khác gọi tới vẫn giữ nguyên tên.
      return esbuild.transformSync(src, { loader: ext.slice(1), minify: true, legalComments: 'none', charset: 'utf8' }).code;
    } catch (err) {
      logger.warn?.(`[static] không nén gọn được ${path.relative(root, abs)}: ${err.message}`);
      return src;
    }
  }

  function pickEncoding(accept = '') {
    const a = String(accept);
    if (/\bbr\b/.test(a) && !/\bbr;q=0(\.0*)?\b/.test(a)) return 'br';
    if (/\bgzip\b/.test(a) && !/\bgzip;q=0(\.0*)?\b/.test(a)) return 'gzip';
    return null;
  }
  function compressed(entry, enc) {
    if (!entry[enc]) {
      entry[enc] = enc === 'br'
        ? zlib.brotliCompressSync(entry.body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: production ? 11 : 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: entry.body.length } })
        : zlib.gzipSync(entry.body, { level: production ? 9 : 6 });
    }
    return entry[enc];
  }

  /** Lấy bản đã xử lý của 1 file; null nếu không tồn tại. */
  function load(abs, ext) {
    const hit = cache.get(abs);
    if (hit && production) return hit;
    const st = statFile(abs);
    if (!st) { cache.delete(abs); return null; }
    if (hit && hit.mtimeMs === st.mtimeMs && ext !== '.html') return hit;
    let body = fs.readFileSync(abs, 'utf8');
    if (ext === '.html') body = body.replace(ASSET_REF, (m, attr, ref) => {
      const h = hashOf(ref);
      return h ? `${attr}${ref}?v=${h}` : m;
    });
    else body = transform(abs, ext, body);
    const buf = Buffer.from(body, 'utf8');
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 12);
    const entry = { mtimeMs: st.mtimeMs, body: buf, hash, etag: `"${hash}"` };
    cache.set(abs, entry);
    return entry;
  }

  function hashOf(ref) {
    const r = resolveFile(ref);
    if (!r) return null;
    const e = load(r.abs, r.ext);
    return e ? e.hash : null;
  }

  /** Băm sẵn toàn bộ CSS/JS lúc khởi động (production) để request đầu tiên không phải chờ esbuild. */
  function warmUp() {
    const walk = (dir) => {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, d.name);
        if (d.isDirectory()) walk(abs);
        else { const ext = path.extname(d.name).toLowerCase(); if (TYPES[ext]) load(abs, ext); }
      }
    };
    try { walk(root); } catch (err) { logger.warn?.('[static] warm-up lỗi:', err.message); }
    return cache.size;
  }

  function middleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.path.startsWith('/api/') || req.path === '/ws') return next();
    const r = resolveFile(req.path);
    if (!r) return next();
    const entry = load(r.abs, r.ext);
    if (!entry) return next();

    res.setHeader('Content-Type', TYPES[r.ext]);
    // HTML công khai: chèn thẻ SEO/chia sẻ theo từng trang (tiêu đề ngành, ảnh bìa tin…) – nội dung đổi theo dữ liệu
    // nên không dùng ETag/bản nén sẵn; middleware compression nén phản hồi này.
    if (r.ext === '.html' && decorateHtml) {
      res.setHeader('Cache-Control', 'no-cache');
      return Promise.resolve(decorateHtml(req, entry.body.toString('utf8')))
        .then((html) => (req.method === 'HEAD' ? res.end() : res.end(html)))
        .catch(next);
    }
    res.setHeader('ETag', entry.etag);
    if (r.ext === '.html') res.setHeader('Cache-Control', 'no-cache');
    else res.setHeader('Cache-Control', req.query.v === entry.hash ? ONE_YEAR : 'no-cache');

    const inm = req.headers['if-none-match'];
    if (inm && inm.split(/\s*,\s*/).some((t) => t.replace(/^W\//, '') === entry.etag)) {
      res.statusCode = 304;
      return res.end();
    }
    // Nén sẵn 1 lần rồi giữ trong bộ nhớ (brotli/gzip mức cao nhất) thay vì nén lại ở mỗi lượt tải:
    // thử tải 500 người cho thấy nén lúc chạy chiếm ~9% CPU máy chủ.
    let body = entry.body;
    res.setHeader('Vary', 'Accept-Encoding');
    if (body.length >= 1024) {
      const enc = pickEncoding(req.headers['accept-encoding']);
      if (enc) {
        body = compressed(entry, enc);
        res.setHeader('Content-Encoding', enc);
      }
    }
    res.setHeader('Content-Length', body.length);
    return req.method === 'HEAD' ? res.end() : res.end(body);
  }

  return { middleware, warmUp, hashOf };
}

module.exports = { createStaticAssets };
