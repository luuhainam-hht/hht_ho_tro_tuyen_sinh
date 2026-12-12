'use strict';
/**
 * Điểm vào HTTP + WebSocket (chung cổng) + frontend tĩnh.
 * Thứ tự middleware có chủ đích:
 *   helmet (CSP) → chặn origin lạ theo host → cors → json → rate-limit từng route
 *   → route cụ thể → route mount '/api' trần (SAU CÙNG) → static → 404 JSON/HTML → error handler
 * Khởi động: runMigrations → configService.loadAll → scheduler/jobRunner → listen. SIGTERM: tắt an toàn.
 */
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');

const { createContainer } = require('./container');
const { runMigrations } = require('./migrations/runMigrations');
const { buildCsp, ALLOWED_ORIGINS } = require('./config/security');
const originGuard = require('./middleware/originGuard');
const { requireAuth } = require('./middleware/auth');
const { createRateLimits } = require('./middleware/rateLimits');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { createStaticAssets } = require('./middleware/staticAssets');
const { permissionsPolicy, noStoreSensitive, adminIpGuard } = require('./middleware/securityExtras');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const JSON_BODY_LIMIT = '64kb';
const PHOTO_BODY_LIMIT = '900kb';
const PHOTO_UPLOAD_PATH = /^\/api\/admin\/contact-cards\/(\d+|me)\/photo$/;
const MEDIA_UPLOAD_PATH = /^\/api\/admin\/media\/?$/; // ảnh ngành/tin tức: data URL ≤ 800 KB ảnh
const MEDIA_BODY_LIMIT = '1200kb';
const SHUTDOWN_TIMEOUT_MS = 8_000;
const STATIC_MAX_AGE_MS = 60 * 60 * 1000;
const FONT_CACHE = 'public, max-age=31536000, immutable'; // tên file phông không bao giờ đổi nội dung
const IMAGE_CACHE = 'public, max-age=86400'; // ảnh/logo: 1 ngày, sau đó hỏi lại bằng ETag

function createApp(c) {
  const app = express();
  const limits = createRateLimits({ enabled: c.env.RATE_LIMIT_ENABLED });
  const deps = { ...c, limits };
  app.disable('x-powered-by');
  app.set('trust proxy', c.env.TRUST_PROXY);

  app.use(helmet({
    contentSecurityPolicy: buildCsp({
      getEmbedOrigins: () => { try { return c.configService.get('ALLOWED_EMBED_ORIGINS'); } catch { return []; } },
      isProduction: c.env.NODE_ENV === 'production',
    }),
    crossOriginEmbedderPolicy: false,
    // Mặc định helmet đặt X-Frame-Options: SAMEORIGIN -> chặn nhúng widget; CSP frame-ancestors đã kiểm soát thay.
    frameguard: false,
  }));
  app.use(permissionsPolicy);
  app.use(noStoreSensitive);
  app.use(adminIpGuard(c.env.ADMIN_IP_ALLOWLIST, c.logger));
  // gzip/brotli cho HTML, CSS, JS, JSON (CSS 66 KB -> khoảng 13 KB qua mạng). Bỏ qua phản hồi nhỏ hơn 1 KB.
  app.use(compression({ threshold: 1024 }));
  app.use(originGuard(c.isOriginAllowed));
  app.use(cors({ origin: (o, cb) => cb(null, ALLOWED_ORIGINS.includes(o)), allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600 }));
  // rawBody: Messenger ký HMAC trên byte gốc của body.
  // Ảnh thẻ cán bộ tư vấn (data URL đã thu nhỏ ở trình duyệt, ≤ 512 KB ảnh) cần body lớn hơn 64 KB: chỉ mở cho đúng 2 đường này.
  app.use(PHOTO_UPLOAD_PATH, express.json({ limit: PHOTO_BODY_LIMIT }));
  app.use(MEDIA_UPLOAD_PATH, express.json({ limit: MEDIA_BODY_LIMIT }));
  app.use('/api/admin/import/paste', express.json({ limit: '600kb' })); // bảng dán từ Excel (Nhập liệu AI)
  app.use(express.json({ limit: JSON_BODY_LIMIT, verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/messenger')) req.rawBody = buf; } }));
  // Sau khi đọc xong body: ngữ cảnh (nguồn thí sinh) giữ nguyên tới lúc ghi CSDL.
  app.use(require('./utils/requestContext').middleware);

  app.use('/api/auth/login', limits.login);
  app.use('/api', limits.api);

  const staff = requireAuth(c.authService);
  app.use('/api/auth', require('./routes/authRoutes')(deps));
  app.use('/api/chat', require('./routes/chatRoutes')(deps));
  app.use('/api/handbook', require('./routes/handbookRoutes')(deps));
  app.use('/api/recommend', require('./routes/recommendRoutes')(deps));
  app.use('/api/appointments', require('./routes/appointmentRoutes')(deps));
  app.use('/api/messenger', require('./routes/messengerRoutes')(deps));
  app.use('/api/admin/kb', staff, require('./routes/adminKbRoutes')(deps));
  app.use('/api/admin/faq', staff, require('./routes/adminFaqRoutes')(deps));
  app.use('/api/admin/catalog', staff, require('./routes/adminMajorRoutes')(deps));
  app.use('/api/admin/contact-cards', staff, require('./routes/adminContactCardRoutes')(deps));
  app.use('/api/admin/handoffs', staff, require('./routes/adminHandoffRoutes')(deps));
  app.use('/api/admin/analytics', staff, require('./routes/adminAnalyticsRoutes')(deps));
  app.use('/api/admin/appointments', staff, require('./routes/adminAppointmentRoutes')(deps));
  app.use('/api/admin/staff', staff, require('./routes/adminStaffRoutes')(deps));
  app.use('/api/admin/system', staff, require('./routes/adminConfigRoutes')(deps));
  app.use('/api/admin/ai', staff, require('./routes/adminAiRoutes')(deps));
  app.use('/api/admin/audit', staff, require('./routes/adminAuditRoutes')(deps));
  app.use('/api/admin/archive', staff, require('./routes/adminArchiveRoutes')(deps));
  app.use('/api/admin/import', staff, require('./routes/adminImportRoutes')(deps));
  app.use('/api/admin/recommend', staff, require('./routes/adminRecommendRoutes')(deps));
  const content = require('./routes/contentRoutes');
  const adminContent = require('./routes/adminContentRoutes');
  app.use('/api/news', content.newsRoutes(deps));
  app.use('/api/media', content.mediaRoutes(deps));
  app.use('/api/consult', content.consultRoutes(deps));
  const registration = require('./routes/registrationRoutes');
  app.use('/api/registrations', registration.publicRegistrationRoutes(deps));
  app.use('/api/admin/registrations', staff, registration.adminRegistrationRoutes(deps));
  const events = require('./routes/eventRoutes');
  app.use('/api/events', events.publicEventRoutes(deps));
  app.use('/api/admin/events', staff, events.adminEventRoutes(deps));
  const qrLinks = require('./routes/trackingLinkRoutes');
  app.use('/api/admin/qr-links', staff, qrLinks.adminQrLinkRoutes(deps));
  app.get('/q/:code', qrLinks.qrRedirectRoute(deps));
  app.use('/api/admin/prospects', staff, require('./routes/prospectRoutes')(deps));
  app.use('/api/admin/faculties', staff, require('./routes/adminFacultyRoutes')(deps));
  app.use('/api/admin/news', staff, adminContent.adminNewsRoutes(deps));
  app.use('/api/admin/media', staff, adminContent.adminMediaRoutes(deps));
  app.use('/api/admin/site-content', staff, adminContent.adminSiteContentRoutes(deps));
  app.use('/api/admin/survey', staff, adminContent.adminSurveyRoutes(deps));
  app.use('/api/admin/popular-questions', staff, adminContent.adminPopularRoutes(deps));
  app.use('/api/admin/consult', staff, adminContent.adminConsultRoutes(deps));
  app.use('/api/admin/reports', staff, adminContent.adminReportRoutes(deps));
  app.use('/api', require('./routes/publicRoutes')(deps)); // mount trần: luôn SAU CÙNG

  // SEO: robots.txt, sitemap.xml, thẻ chia sẻ trong HTML (trang chi tiết ngành/tin lấy tiêu đề, ảnh từ CSDL).
  const seo = c.seoService;
  if (seo) {
    app.get('/robots.txt', (req, res) => res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(seo.robots(req)));
    app.get('/sitemap.xml', async (req, res, next) => {
      try { res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(await seo.sitemap(req)); } catch (err) { next(err); }
    });
  }
  const assets = c.staticAssets || createStaticAssets(PUBLIC_DIR, { production: c.env.NODE_ENV === 'production', logger: c.logger, decorateHtml: seo ? seo.decorate : null });
  if (c.env.NODE_ENV === 'production') assets.warmUp();
  app.use(assets.middleware); // HTML/CSS/JS: nén gọn + tự gắn mã phiên bản + cache 1 năm
  app.use(express.static(PUBLIC_DIR, {
    extensions: ['html'],
    maxAge: STATIC_MAX_AGE_MS,
    setHeaders(res, filePath) {
      // sw.js + manifest luôn kiểm tra bản mới, nếu không người dùng kẹt bản cũ sau khi deploy.
      if (/\.(html|webmanifest)$/.test(filePath) || filePath.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
      else if (filePath.endsWith('.woff2')) res.setHeader('Cache-Control', FONT_CACHE);
      else if (/\.(png|jpe?g|webp|svg|ico|gif)$/i.test(filePath)) res.setHeader('Cache-Control', IMAGE_CACHE);
    },
  }));
  app.use(notFound);
  app.use(errorHandler(c.logger, { onServerError: c.healthMonitor ? (err, req) => c.healthMonitor.reportError(err, { method: req.method, path: req.originalUrl }) : null }));
  return app;
}

async function start() {
  const c = createContainer();
  const { logger, env } = c;
  env.assertProductionSecrets(); // production thiếu bí mật -> dừng ngay, không chạy với khóa mã hóa tạm
  await runMigrations(c.db, { logger });
  logger.info(`[boot] nạp ${await c.configService.loadAll()} tham số cấu hình`);
  await c.refreshMajors();
  // Khóa API do Admin thêm (lưu mã hóa). Lỗi ở đây không được chặn khởi động: vẫn còn khóa .env / FAQ.
  try { await c.aiKeyService.reload(); } catch (err) { logger.warn('[boot] không nạp được khóa API từ CSDL:', err.message); }
  await c.pgBus.start(c.onBusEvent);
  if (env.SCHEDULER_ENABLED) c.scheduler.start();
  if (env.JOB_RUNNER_ENABLED) c.jobRunner.start();
  if (!c.llm.available()) logger.warn('[boot] Chưa có khóa AI (Groq/Gemini – thêm ở trang Quản trị > Cài đặt AI hoặc GROQ_API_KEYS/GEMINI_API_KEYS) hoặc AI đang tắt: trợ lý trả lời bằng FAQ + trích dẫn văn bản.');
  else if (c.llm.providers) {
    const p = c.llm.providers();
    logger.info(`[boot] AI: chat ưu tiên ${p.chat} · Groq ${p.groqKeys} khóa · Gemini ${p.geminiKeys} khóa${p.geminiKeys ? '' : ' (chưa tra Google/vector/đọc ảnh được)'}`);
  }

  const server = http.createServer(createApp(c));
  c.wsHub.attach(server);
  await new Promise((r) => server.listen(env.PORT, r));
  logger.info(`[boot] HHT Tuyển sinh AI chạy tại cổng ${env.PORT} (instance ${env.INSTANCE_ID})`);
  // Lỗi chưa được bắt ở đâu (promise bị từ chối, lỗi trong việc nền…) -> ghi log + báo Telegram ngay.
  process.on('unhandledRejection', (reason) => {
    logger.error('[process] promise bị từ chối chưa xử lý:', reason);
    c.healthMonitor.reportError(reason, { source: 'Lỗi chưa xử lý (unhandledRejection)' });
  });
  c.telegramBot.start({ onStart: c.authService.handleTelegramStart, onCallback: c.authService.handleTelegramCallback, onCommand: c.telegramCommands.handle });
  // Báo máy chủ (khởi động lại) qua Telegram: khởi động bất thường lúc nửa đêm là dấu hiệu cần kiểm tra.
  if (env.NODE_ENV === 'production' && c.healthMonitor.channels().length) {
    const time = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    c.healthMonitor.notify(`🟢 ${env.PUBLIC_BASE_URL || 'HHT Tuyển sinh'}: máy chủ vừa khởi động (${time}, bản ${env.INSTANCE_ID}). 2 lớp bắt buộc: ${c.configService.get('TWO_FACTOR_REQUIRED')}.`).catch(() => {});
  }

  let stopping = false;
  async function shutdown(signal) {
    if (stopping) return;
    stopping = true;
    logger.info(`[shutdown] nhận ${signal}, dừng nhận kết nối mới…`);
    setTimeout(() => { logger.error('[shutdown] quá thời gian, buộc thoát'); process.exit(1); }, SHUTDOWN_TIMEOUT_MS).unref();
    try {
      c.telegramBot.stop();
      await c.scheduler.stop();
      await c.jobRunner.stop();
      await c.wsHub.close();
      await new Promise((r) => server.close(r));
      await c.pgBus.stop();
      await c.db.end();
      logger.info('[shutdown] đã tắt an toàn');
      process.exit(0);
    } catch (err) {
      logger.error('[shutdown] lỗi:', err);
      process.exit(1);
    }
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  return { server, container: c };
}

if (require.main === module) {
  start().catch((err) => { console.error('[boot] khởi động thất bại:', err); process.exit(1); });
}

module.exports = { createApp, start };
