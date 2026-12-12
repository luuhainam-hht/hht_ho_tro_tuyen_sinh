'use strict';
/**
 * SEO & chia sẻ mạng xã hội cho trang công khai (trang dựng bằng JavaScript nên Google/Facebook/Zalo
 * không thấy nội dung nếu chỉ đọc HTML gốc):
 *   - chèn thẻ chia sẻ (og:*, twitter:*), đường dẫn chuẩn (canonical) vào mọi trang;
 *   - trang chi tiết ngành / tin tức: tiêu đề, mô tả, ảnh bìa và dữ liệu có cấu trúc (JSON-LD Course / NewsArticle)
 *     lấy từ CSDL ngay ở máy chủ;
 *   - trang chủ: JSON-LD EducationalOrganization (tên trường, hotline, địa chỉ);
 *   - /sitemap.xml (trang tĩnh + mọi ngành đang tuyển + tin đã đăng) và /robots.txt.
 * Dữ liệu ngành/tin giữ trong bộ nhớ 5 phút để không truy vấn CSDL ở mỗi lượt tải trang.
 */
const STATIC_PAGES = [
  ['/', 'daily', '1.0'], ['/nganh.html', 'daily', '0.9'], ['/dang-ky-xet-tuyen.html', 'weekly', '0.9'], ['/tin-tuc.html', 'daily', '0.8'],
  ['/ho-so.html', 'weekly', '0.8'], ['/lich-tuyen-sinh.html', 'weekly', '0.8'], ['/dat-lich.html', 'weekly', '0.8'], ['/goi-y-nganh.html', 'monthly', '0.7'],
  ['/lo-trinh.html', 'monthly', '0.7'], ['/so-sanh-nganh.html', 'monthly', '0.6'], ['/su-kien.html', 'weekly', '0.7'], ['/cam-nang.html', 'weekly', '0.7'],
  ['/lien-he.html', 'monthly', '0.6'], ['/huong-dan-dang-ky.html', 'monthly', '0.6'], ['/thanh-vien.html', 'yearly', '0.3'],
];
const CACHE_MS = 5 * 60_000;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmlEsc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = (s, n = 160) => {
  const t = String(s ?? '').replace(/[#*_>`[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t;
};
// JSON trong <script>: chặn "</script>" và ký tự phá HTML.
const ldJson = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

function createSeoService({ db, env, configService, logger = console }) {
  const cache = new Map();
  async function cached(key, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await fn().catch((err) => { logger.warn?.('[seo]', err.message); return null; });
    cache.set(key, { at: Date.now(), value });
    if (cache.size > 2000) cache.delete(cache.keys().next().value);
    return value;
  }
  const cfg = (k, d) => configService.getOr(k, d);
  const baseUrl = (req) => env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`;
  const year = () => cfg('CURRENT_ADMISSION_YEAR', null);

  const major = (code) => cached(`m:${code}`, async () => (await db.query(
    `SELECT code, name, faculty, description, cover_media_id, levels, highlights FROM majors WHERE code = ? AND is_active`, [code])).rows[0] || null);
  const news = (slug) => cached(`n:${slug}`, async () => (await db.query(
    `SELECT slug, title, summary, cover_media_id, published_at, updated_at FROM news_posts WHERE slug = ? AND status = 'PUBLISHED'`, [slug])).rows[0] || null);

  function org(base) {
    return {
      '@type': 'EducationalOrganization', name: cfg('SCHOOL_NAME', 'Trường Cao đẳng Công nghệ cao Hà Nội'), url: `${base}/`,
      logo: `${base}/img/logo-hht.png`, telephone: cfg('HOTLINE', '') || undefined,
      address: cfg('SUBMISSION_ADDRESS', '') ? { '@type': 'PostalAddress', streetAddress: cfg('SUBMISSION_ADDRESS', ''), addressCountry: 'VN' } : undefined,
    };
  }

  /** Thông tin riêng của trang (null = dùng tiêu đề/mô tả sẵn có trong HTML). */
  async function pageMeta(req, base) {
    const p = req.path.replace(/\.html$/, '');
    if (p === '/nganh-chi-tiet' && req.query.code) {
      const m = await major(String(req.query.code).slice(0, 40));
      if (!m) return null;
      const desc = plain(m.description || (m.highlights || []).join('. ') || `Ngành ${m.name} – Khoa ${m.faculty}: hệ đào tạo, học phí, cơ hội việc làm.`);
      return {
        title: `Ngành ${m.name} – Tuyển sinh HHT`, description: desc, image: m.cover_media_id ? `${base}/api/media/${m.cover_media_id}` : null, type: 'website',
        canonical: `${base}/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`,
        ld: { '@context': 'https://schema.org', '@type': 'Course', name: m.name, description: desc, courseCode: m.code, provider: org(base), url: `${base}/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}` },
      };
    }
    if (p === '/tin-tuc-chi-tiet' && req.query.slug) {
      const n = await news(String(req.query.slug).slice(0, 120));
      if (!n) return null;
      const url = `${base}/tin-tuc-chi-tiet.html?slug=${encodeURIComponent(n.slug)}`;
      return {
        title: `${n.title} – Tuyển sinh HHT`, description: plain(n.summary || n.title), image: n.cover_media_id ? `${base}/api/media/${n.cover_media_id}` : null, type: 'article', canonical: url,
        ld: { '@context': 'https://schema.org', '@type': 'NewsArticle', headline: plain(n.title, 110), description: plain(n.summary), datePublished: n.published_at, dateModified: n.updated_at || n.published_at,
          image: n.cover_media_id ? [`${base}/api/media/${n.cover_media_id}`] : undefined, publisher: org(base), mainEntityOfPage: url },
      };
    }
    if (p === '/' || p === '/index') return { ld: { '@context': 'https://schema.org', ...org(base) }, canonical: `${base}/` };
    return null;
  }

  /** Bản HTML đã chèn thẻ, giữ 5 phút theo trang + mã ngành/tin (trang chủ, danh sách… mở nhiều lần không phải dựng lại). */
  const pageCache = new Map();
  async function decorate(req, html) {
    const ident = String(req.query.code || req.query.slug || '').slice(0, 120);
    const key = `${baseUrl(req)}|${req.path}|${ident}|${html.length}`;
    const hit = pageCache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.html;
    const out = await build(req, html);
    pageCache.set(key, { at: Date.now(), html: out });
    if (pageCache.size > 500) pageCache.delete(pageCache.keys().next().value);
    return out;
  }

  /** Chèn thẻ vào <head>. Lỗi bất kỳ -> trả HTML gốc (không bao giờ làm hỏng trang). */
  async function build(req, html) {
    try {
      if (/\/admin(\.html)?$/.test(req.path)) return html;
      const base = baseUrl(req);
      const meta = (await pageMeta(req, base)) || {};
      let out = html;
      if (meta.title) out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(meta.title)}</title>`);
      if (meta.description) {
        out = /<meta name="description"[^>]*>/.test(out)
          ? out.replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(meta.description)}">`)
          : out.replace('</head>', `  <meta name="description" content="${esc(meta.description)}">\n</head>`);
      }
      const title = meta.title || (/<title>([\s\S]*?)<\/title>/.exec(out) || [])[1] || 'Tuyển sinh HHT';
      const desc = meta.description || (/<meta name="description" content="([^"]*)"/.exec(out) || [])[1] || '';
      const pathOnly = req.path === '/index.html' ? '/' : req.path;
      const canonical = meta.canonical || `${base}${pathOnly}`;
      const image = meta.image || `${base}/img/logo-hht-full.png`;
      const tags = [
        `<link rel="canonical" href="${esc(canonical)}">`,
        '<meta property="og:site_name" content="Tuyển sinh HHT – Trường Cao đẳng Công nghệ cao Hà Nội">',
        '<meta property="og:locale" content="vi_VN">',
        `<meta property="og:type" content="${meta.type || 'website'}">`,
        `<meta property="og:title" content="${esc(title.replace(/&amp;/g, '&'))}">`,
        desc ? `<meta property="og:description" content="${esc(desc.replace(/&amp;/g, '&'))}">` : '',
        `<meta property="og:url" content="${esc(canonical)}">`,
        `<meta property="og:image" content="${esc(image)}">`,
        `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">`,
        meta.ld ? ldJson(meta.ld) : '',
      ].filter(Boolean).map((t) => `  ${t}`).join('\n');
      return out.replace('</head>', `${tags}\n</head>`);
    } catch (err) {
      logger.warn?.('[seo] decorate lỗi:', err.message);
      return html;
    }
  }

  async function sitemap(req) {
    const base = baseUrl(req);
    const [majors, posts, facs] = await Promise.all([
      cached('sitemap:majors', async () => (await db.query(`SELECT code, updated_at FROM majors WHERE is_active${year() ? ' AND admission_year = ?' : ''} ORDER BY code`, year() ? [year()] : [])).rows),
      cached('sitemap:news', async () => (await db.query(`SELECT slug, COALESCE(updated_at, published_at) AS at FROM news_posts WHERE status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1000`)).rows),
      cached('sitemap:faculties', async () => (await db.query(`SELECT name, updated_at FROM faculty_profiles WHERE intro <> '' OR jsonb_array_length(people) > 0`)).rows),
    ]);
    const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
    const url = (loc, freq, prio, mod) => `  <url><loc>${xmlEsc(loc)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}<changefreq>${freq}</changefreq><priority>${prio}</priority></url>`;
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...STATIC_PAGES.map(([p, f, pr]) => url(`${base}${p}`, f, pr)),
      ...(majors || []).map((m) => url(`${base}/nganh-chi-tiet.html?code=${encodeURIComponent(m.code)}`, 'weekly', '0.8', day(m.updated_at))),
      ...(facs || []).map((f) => url(`${base}/khoa.html?ten=${encodeURIComponent(f.name)}`, 'monthly', '0.6', day(f.updated_at))),
      ...(posts || []).map((n) => url(`${base}/tin-tuc-chi-tiet.html?slug=${encodeURIComponent(n.slug)}`, 'monthly', '0.6', day(n.at))),
      '</urlset>',
    ].join('\n');
  }

  const robots = (req) => ['User-agent: *', 'Allow: /', 'Disallow: /admin', 'Disallow: /admin.html', 'Disallow: /api/', 'Disallow: /hen.html', 'Disallow: /q/', '', `Sitemap: ${baseUrl(req)}/sitemap.xml`, ''].join('\n');

  return { decorate, sitemap, robots, pageMeta };
}

module.exports = { createSeoService };
