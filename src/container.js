'use strict';
/**
 * Composition root: lắp ráp mọi phụ thuộc một lần. Service nhận phụ thuộc qua tham số -> test thay
 * DB/LLM giả dễ dàng; server và CLI (scripts/) dùng chung một cách lắp.
 */
const path = require('node:path');
const env = require('./config/env');
const { getDb } = require('./config/db');
const { createConfigService } = require('./config/configService');
const { createOriginChecker } = require('./config/security');
const { createWsHub } = require('./websocket/wsHub');
const { createPgBus } = require('./realtime/pgBus');
const { createLlmClient } = require('./services/ai/llmClient');
const { createAiKeyService } = require('./services/ai/aiKeyService');
const { createAuthService } = require('./services/authService');
const { createStaffService } = require('./services/staffService');
const { createIntentClassifier } = require('./services/intentClassifier');
const { createRuleAssistant } = require('./services/ruleAssistant');
const { createFaqMatcher } = require('./services/faqMatcher');
const { createRetriever } = require('./services/rag/retriever');
const { createLiveKnowledge } = require('./services/rag/liveKnowledge');
const { createAnswerService } = require('./services/rag/answerService');
const { createDataAnswerer } = require('./services/rag/dataAnswerer');
const { createNextActions } = require('./services/rag/nextActions');
const { createSecurityGuard } = require('./services/securityGuard');
const { createGroqClient } = require('./services/ai/groqClient');
const { createMindtekClient } = require('./services/ai/mindtekClient');
const { createAiUsageMeter } = require('./services/ai/aiUsageMeter');
const { createHealthMonitor } = require('./services/healthMonitor');
const { createChangeNotifier } = require('./services/changeNotifier');
const { createAuditSeal } = require('./services/auditSeal');
const { createTelegramCommands } = require('./services/telegramCommands');
const { createZaloZns } = require('./services/zaloZns');
const { createAppointmentReminder } = require('./services/submission/appointmentReminder');
const auditRepository = require('./repositories/auditRepository');
const { createTelegramBot } = require('./services/telegramBot');
const { createIngestService } = require('./services/rag/ingestService');
const { createKbService } = require('./services/kbService');
const { createFaqService } = require('./services/faqService');
const { createHandoffService } = require('./services/handoffService');
const { createHandbookService } = require('./services/handbookService');
const { createContactCardService } = require('./services/contactCardService');
const { createRecommendService } = require('./services/recommendService');
const { createAnalyticsService } = require('./services/analyticsService');
const { createMaintenanceService } = require('./services/maintenanceService');
const { createMessengerService } = require('./services/messengerService');
const { createAppointmentService } = require('./services/submission/appointmentService');
const { createRegistrationService } = require('./services/registrationService');
const { createImportService } = require('./services/importService');
const { createVisitorHasher } = require('./services/visitor');
const { createJobRunner } = require('./services/jobRunner');
const { createBackupService } = require('./services/backupService');
const { createWeeklyReport } = require('./services/weeklyReport');
const { createEventService } = require('./services/eventService');
const { createProspectService } = require('./services/prospectService');
const { createSeoService } = require('./services/seoService');
const { createFacultyService } = require('./services/facultyService');
const { createTrackingLinkService } = require('./services/trackingLinkService');
const { createScheduler } = require('./services/scheduler');
const { createLevelService } = require('./services/levelService');
const { createFeeService } = require('./services/feeService');
const { createOtpService } = require('./services/otpService');
const { createQuotaService } = require('./services/quotaService');
const { createRecommendQuestionService } = require('./services/recommendQuestionService');
const { createMediaService } = require('./services/mediaService');
const { createNewsService } = require('./services/newsService');
const { createSiteContentService } = require('./services/siteContentService');
const { createConsultService } = require('./services/consultService');
const { createSurveyService } = require('./services/surveyService');
const { createPopularQuestionService } = require('./services/popularQuestionService');

function createContainer({ db = getDb(), logger = console, llmTransport, groqTransport, mindtekTransport, fetchImpl, telegramBot: telegramBotOverride = null } = {}) {
  const isOriginAllowed = createOriginChecker();
  // authService cần chính sách đăng nhập từ configService, nhưng configService lại cần broadcast của wsHub
  // (wsHub cần authService) -> truyền tham chiếu lười, đọc khi có yêu cầu đăng nhập.
  let configService = null;
  const lazyConfig = { getOr: (k, d) => (configService ? configService.getOr(k, d) : d) };
  const telegramBot = telegramBotOverride || createTelegramBot({ env, logger }); // kiểm thử truyền bot giả
  const authService = createAuthService({ db, configService: lazyConfig, telegramBot, logger });
  const wsHub = createWsHub({ isOriginAllowed, resolveToken: (t) => authService.resolveToken(t).catch(() => null), logger });
  const pgBus = createPgBus({ db, logger });
  wsHub.useBus(pgBus);
  const { broadcast } = wsHub;

  configService = createConfigService({ db, broadcast });
  // Groq: sinh câu trả lời/phân tích (nhanh); Gemini: tra Google, vector, đọc ảnh/PDF. Khóa Groq chỉ ở .env / CSDL (mã hóa).
  const aiMeter = createAiUsageMeter({ db, configService, logger });
  const groq = createGroqClient({ apiKeys: groqTransport?.keys || env.GROQ_API_KEYS, configService, logger, meter: aiMeter, ...(groqTransport ? { transport: groqTransport } : {}) });
  // Mindtek: nhà cung cấp thứ 3 (bot.mindtek.ai) gọi ngầm từ máy chủ. Test không có transport giả -> không gọi mạng thật.
  const mindtek = createMindtekClient({ configService, logger, meter: aiMeter, ...(mindtekTransport ? { transport: mindtekTransport } : {}) });
  const llm = createLlmClient({ apiKeys: env.GEMINI_API_KEYS, configService, logger, groq, meter: aiMeter, mindtek: mindtekTransport || !process.env.HHT_TEST ? mindtek : null, ...(llmTransport ? { transport: llmTransport } : {}) });
  const aiKeyService = createAiKeyService({ db, llm, secret: env.SECRET_ENCRYPTION_KEY, broadcast, logger });
  const uploadDir = path.resolve(env.UPLOAD_DIR);

  const levelService = createLevelService({ db, broadcast, logger });
  // Danh sách ngành cho bộ phân loại: nạp lười, làm mới mỗi 5 phút (kèm danh mục hệ tuyển sinh).
  let majorsCache = { at: 0, rows: [] };
  const refreshMajors = async () => {
    await levelService.refresh();
    await siteContentService.refresh();
    const { rows } = await db.query('SELECT code, name FROM majors WHERE is_active');
    majorsCache = { at: Date.now(), rows };
  };
  const classifier = createIntentClassifier({ getMajors: () => majorsCache.rows });

  const faqMatcher = createFaqMatcher({ db, configService });
  const liveKnowledge = createLiveKnowledge({ db, configService, logger });
  const retriever = createRetriever({ db, configService, liveKnowledge });
  const ruleAssistant = createRuleAssistant({ configService });
  // Bí mật thật của máy chủ: nếu lọt vào câu trả lời (AI bị lừa, tài liệu chứa khóa…) sẽ bị xóa trước khi gửi.
  const securityGuard = createSecurityGuard({
    secrets: () => [
      env.DATABASE_URL, process.env.NEON_DATABASE_URL, process.env.POSTGRES_PASSWORD, env.SECRET_ENCRYPTION_KEY, env.VISITOR_HASH_SECRET,
      env.ADMIN_INITIAL_PASSWORD, env.MESSENGER_APP_SECRET, env.MESSENGER_PAGE_TOKEN, env.MESSENGER_VERIFY_TOKEN,
      env.ALERT_TELEGRAM_BOT_TOKEN, env.ZALO_APP_SECRET, env.ZALO_REFRESH_TOKEN,
      ...(llm.secretValues ? llm.secretValues() : []),
    ],
  });
  const dataAnswerer = createDataAnswerer({ db, configService, logger });
  const answerService = createAnswerService({ db, configService, llm, faqMatcher, retriever, ruleAssistant, classifier, broadcast, logger, securityGuard, dataAnswerer, nextActions: createNextActions({ db, configService, logger }) });
  const ingestService = createIngestService({ db, llm, broadcast, uploadDir, logger, configService });
  const kbService = createKbService({ db, configService, broadcast, uploadDir });
  const faqService = createFaqService({ db, configService, broadcast });
  const handoffService = createHandoffService({ db, configService, broadcast, classifier });
  const recommendQuestionService = createRecommendQuestionService({ db, broadcast });
  const quotaService = createQuotaService({ db, configService });
  const recommendService = createRecommendService({ db, configService, llm, logger, questionService: recommendQuestionService, quotaService });
  const feeService = createFeeService({ db, configService, broadcast });
  // Zalo: báo lỗi làm mới mã qua kênh cảnh báo (healthMonitor tạo sau – chỉ gọi lúc chạy, không lúc khởi tạo)
  const zalo = createZaloZns({ db, env, configService, logger, ...(fetchImpl ? { fetchImpl } : {}), onAlert: (t) => healthMonitor.notify(t).catch(() => {}) });
  const otpService = createOtpService({ db, configService, logger, zalo, ...(fetchImpl ? { fetchImpl } : {}) });
  const appointmentReminder = createAppointmentReminder({ db, configService, zalo, sendSms: otpService.sendSms, logger });
  const mediaService = createMediaService({ db });
  const newsService = createNewsService({ db, broadcast, mediaService });
  const siteContentService = createSiteContentService({ db, broadcast, logger });
  const consultService = createConsultService({ db, configService, broadcast });
  const popularQuestionService = createPopularQuestionService({ db, configService, siteContentService, logger });
  const surveyService = createSurveyService({ db, configService, siteContentService, quotaService, llm, logger });
  const handbookService = createHandbookService({ db, configService, feeService, quotaService, siteContentService, mediaService });
  const contactCardService = createContactCardService({ db, broadcast });
  const analyticsService = createAnalyticsService({ db, configService, llm, logger });
  const maintenanceService = createMaintenanceService({ db, configService, classifier });
  const appointmentService = createAppointmentService({ db, configService, broadcast, quotaService, otpService });
  const registrationService = createRegistrationService({ db, configService, otpService, zalo, broadcast, logger });
  const importService = createImportService({ db, configService, llm, feeService, faqService, logger, broadcast });
  const messengerService = createMessengerService({ db, configService, answerService, env, logger, ...(fetchImpl ? { fetchImpl } : {}) });
  const staffService = createStaffService({ db, configService });
  const seoService = createSeoService({ db, env, configService, logger });
  const facultyService = createFacultyService({ db, llm, mediaService, broadcast });
  const eventService = createEventService({ db, configService, otpService, zalo, broadcast, logger });
  const trackingLinkService = createTrackingLinkService({ db, broadcast, logger });
  const prospectService = createProspectService({ db, configService, zalo, logger });
  const backupService = createBackupService({ db, env, configService, logger, ...(fetchImpl ? { fetchImpl } : {}) });
  const visitorHash = createVisitorHasher(env.VISITOR_HASH_SECRET);

  const jobRunner = createJobRunner({
    db, workerId: env.INSTANCE_ID, broadcast, logger,
    handlers: {
      INGEST_DOCUMENT: async (p) => {
        const out = await ingestService.processDocument(p.documentId);
        // KB_AUTO_PUBLISH: tài liệu vừa xử lý xong được trợ lý dùng ngay (vẫn ghi nhật ký, vẫn lưu trữ được).
        if (configService.getOr('KB_AUTO_PUBLISH', false) === true) {
          const { rows } = await db.query('SELECT uploaded_by FROM kb_documents WHERE id = ?', [p.documentId]);
          await kbService.publish(p.documentId, { actor: { id: rows[0]?.uploaded_by ?? null }, ip: null, reason: 'Tự công bố sau khi xử lý (KB_AUTO_PUBLISH)' });
          out.published = true;
        }
        return out;
      },
      REEMBED_ALL: (p) => ingestService.reembedMissing({ reset: Boolean(p.reset) }),
      CLASSIFY_MESSAGES: () => maintenanceService.classifyMessages(),
      PURGE_OLD_DATA: async () => {
        const out = await maintenanceService.purgeOldData();
        await otpService.purge().catch((err) => logger.warn('[otp] dọn mã cũ lỗi:', err.message));
        return out;
      },
      GENERATE_SLOTS: () => appointmentService.generateSlots(),
      APPOINTMENT_NO_SHOW: () => appointmentService.markNoShows(),
      VERIFY_AUDIT: () => verifyAuditChain({ source: 'nightly' }),
      BACKUP_DATA: () => backupService.nightly(),
      WEEKLY_REPORT: () => weeklyReport.run(),
    },
  });
  const healthMonitor = createHealthMonitor({ db, llm, env, logger });
  const weeklyReport = createWeeklyReport({ analyticsService, healthMonitor, configService, db, logger });
  const auditSeal = createAuditSeal({ db, logger });
  auditSeal.listen(auditRepository.events);
  /**
   * Kiểm tra toàn vẹn nhật ký (hằng đêm + nút trên trang quản trị): so cả chuỗi băm và mốc đã gửi Telegram.
   * Hỏng -> ghi AUDIT_TAMPER (cảnh báo Telegram ngay). Kết quả lần gần nhất lưu ở notify_state.audit_verify.
   */
  async function verifyAuditChain({ source = 'manual', actorId = null } = {}) {
    await auditSeal.seal();
    const { rows } = await db.query("SELECT value FROM notify_state WHERE key = 'audit_anchor'");
    let expect = null;
    try { expect = rows[0] ? JSON.parse(rows[0].value) : null; } catch { /* mốc hỏng -> chỉ kiểm chuỗi */ }
    const r = await auditSeal.verify({ expect });
    const summary = { ok: r.ok, checked: r.checked, lastSeq: r.lastSeq, lastHash: r.lastHash, problems: r.problems, at: new Date().toISOString(), source, anchor: expect };
    await db.query(`INSERT INTO notify_state (key, value, updated_at) VALUES ('audit_verify', ?, now())
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(summary)]);
    if (!r.ok) {
      await auditRepository.insert(db, { actorId, action: 'AUDIT_TAMPER', targetType: 'SYSTEM', targetId: 'audit_logs', payload: { problems: r.problems.map((p) => p.reason).slice(0, 5), source } });
    }
    return summary;
  }
  const changeNotifier = createChangeNotifier({ db, configService, healthMonitor, logger, auditSeal });
  const telegramCommands = createTelegramCommands({ db, env, healthMonitor, logger });
  // Cảnh báo bảo mật gửi ngay khi ghi nhật ký (chỉ khi đã cấu hình kênh Telegram/webhook).
  if (healthMonitor.channels().length) changeNotifier.listen(auditRepository.events);
  const scheduler = createScheduler({
    db, logger,
    tasks: {
      purgeSessions: () => authService.purgeExpiredSessions(),
      healthAlert: () => healthMonitor.alertTick(), // tự giãn 5 phút/lần; gửi cảnh báo khi có sự cố
      appointmentRemind: async () => { await appointmentReminder.cleanupStuck(); return appointmentReminder.tick(); }, // nhắc lịch hôm trước
      zaloKeepAlive: () => zalo.keepAlive(), // làm mới mã Zalo trước khi hết hạn
      eventRemind: () => eventService.remindTick(), // nhắc người đăng ký Ngày hội/tham quan hôm trước
      sealAudit: () => auditSeal.seal(), // nối nhật ký mới vào chuỗi niêm phong (thường đã làm ngay khi ghi)
      notifyChanges: () => changeNotifier.tick(), // báo thay đổi (đăng nhập, tài khoản, cấu hình…) qua Telegram
      refreshMajors: () => (Date.now() - majorsCache.at > 5 * 60_000 ? refreshMajors() : null),
    },
  });

  function onBusEvent(type, payload) {
    if (type === 'CONFIG_UPDATED' && payload?.key) configService.reload(payload.key).catch((err) => logger.warn('[config] reload lỗi:', err.message));
    if (type === 'LEVELS_UPDATED') levelService.refresh().catch(() => {});
    if (type === 'RECOMMEND_QUESTIONS_UPDATED') recommendQuestionService.invalidate();
    if (type === 'SITE_CONTENT_UPDATED') siteContentService.refresh().catch(() => {});
    if (type === 'AI_KEYS_UPDATED') aiKeyService.reload().catch((err) => logger.warn('[aiKeys] reload lỗi:', err.message));
    wsHub.localBroadcast(type, payload, { remote: true });
  }

  return {
    env, db, logger, isOriginAllowed, wsHub, broadcast, pgBus, configService, llm, aiMeter, aiKeyService, authService, staffService, classifier, faqMatcher, retriever, liveKnowledge,
    answerService, ingestService, kbService, faqService, handoffService, handbookService, contactCardService, recommendService, analyticsService,
    maintenanceService, appointmentService, registrationService, importService, messengerService, levelService, mediaService, newsService, siteContentService, consultService, surveyService, popularQuestionService, feeService, quotaService, otpService, recommendQuestionService, visitorHash, backupService, weeklyReport, eventService, trackingLinkService, prospectService, seoService, facultyService, jobRunner, scheduler, healthMonitor, changeNotifier, auditSeal, verifyAuditChain, telegramBot, telegramCommands, zalo, appointmentReminder, onBusEvent, refreshMajors,
    pgBusState: () => ({ connected: pgBus.isConnected() }),
  };
}

module.exports = { createContainer };
