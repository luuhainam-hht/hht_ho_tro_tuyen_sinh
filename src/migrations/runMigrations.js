'use strict';
const majorProgramRepository = require('../repositories/majorProgramRepository');
/**
 * Migration idempotent chạy MỖI lần khởi động, dưới advisory lock (nhiều bản chạy khởi động cùng lúc
 * không chạy chồng DDL):
 *   1. db/schema.sql (IF NOT EXISTS / CREATE OR REPLACE)
 *   2. tham số mặc định (configDefaults.js) – chỉ thêm khóa mới & cập nhật metadata, KHÔNG ghi đè giá trị
 *   3. MIGRATIONS bổ sung theo id (schema_migrations)
 *   4. dữ liệu tuyển sinh từ db/seed (ON CONFLICT DO NOTHING)
 *   5. Admin đầu tiên từ ADMIN_INITIAL_PASSWORD (bắt buộc đổi mật khẩu khi đăng nhập)
 */
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const env = require('../config/env');
const { CONFIG_DEFAULTS } = require('../config/configDefaults');
const { seedAll } = require('./seedData');
const { assertStrongPassword } = require('../utils/passwordPolicy');
const { RIASEC_ITEMS } = require('../constants/recommendQuestionnaire');

const sqlText = (x) => `'${String(x).replace(/'/g, "''")}'`;
/** 18 câu RIASEC gốc -> bảng recommend_questions (chỉ nạp một lần). */
const SEED_QUESTIONS_SQL = `INSERT INTO recommend_questions (code, type, text, order_no) VALUES ${
  RIASEC_ITEMS.map((q, i) => `(${sqlText(q.id)}, ${sqlText(q.type)}, ${sqlText(q.text)}, ${i + 1})`).join(', ')} ON CONFLICT (code) DO NOTHING;`;

const SCHEMA_FILE = path.join(__dirname, '..', '..', 'db', 'schema.sql');
const MIGRATION_LOCK_KEY = 'hht_ts:migrations';

// Thêm thay đổi schema mới vào CUỐI; không sửa migration đã phát hành.
const MIGRATIONS = [
  // { id: '2027-01-10-add-xyz', sql: 'ALTER TABLE … ADD COLUMN IF NOT EXISTS …' },
  {
    id: '2026-11-16-staff-login-tracking',
    sql: `ALTER TABLE staff ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;`,
  },
  {
    // CSDL tạo trước bản này có CHECK cũ (thiếu AI, AI_KEY) -> nhật ký cài đặt AI bị từ chối.
    id: '2026-11-16-audit-ai-targets',
    sql: `ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY'));`,
  },
  {
    // Vai trò Phòng Tuyển sinh, Cán bộ Khoa (gắn khoa); mục giải thích hệ đào tạo/hỗ trợ học phí;
    // câu trả lời tra cứu trên Internet (nguồn WEB).
    id: '2026-11-17-admission-office-faculty-web',
    sql: `ALTER TABLE staff ADD COLUMN IF NOT EXISTS faculty TEXT;
          ALTER TABLE staff DROP CONSTRAINT IF EXISTS staff_role_check;
          ALTER TABLE staff ADD CONSTRAINT staff_role_check CHECK (role IN ('SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'));
          ALTER TABLE staff_sessions DROP CONSTRAINT IF EXISTS staff_sessions_role_check;
          ALTER TABLE staff_sessions ADD CONSTRAINT staff_sessions_role_check CHECK (role IN ('SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'));
          ALTER TABLE admission_items DROP CONSTRAINT IF EXISTS admission_items_kind_check;
          ALTER TABLE admission_items ADD CONSTRAINT admission_items_kind_check CHECK (kind IN ('DOC_CHECKLIST', 'SCHEDULE', 'ONLINE_GUIDE_STEP', 'CONTACT', 'LEVEL_INFO', 'SUPPORT_INFO'));
          ALTER TABLE chat_messages DROP CONSTRAINT IF EXISTS chat_messages_source_check;
          ALTER TABLE chat_messages ADD CONSTRAINT chat_messages_source_check CHECK (source IN ('RULE', 'FAQ', 'RAG', 'CACHE', 'FALLBACK', 'HANDOFF', 'WEB'));`,
  },
  {
    // Khóa Groq thêm trên trang Cài đặt AI (provider GROQ).
    id: '2026-11-17-ai-keys-groq',
    sql: `ALTER TABLE ai_api_keys DROP CONSTRAINT IF EXISTS ai_api_keys_provider_check;
          ALTER TABLE ai_api_keys ADD CONSTRAINT ai_api_keys_provider_check CHECK (provider IN ('GEMINI', 'GROQ'));`,
  },
  {
    // Dùng cả Groq và Gemini "chan hòa": chat và gợi ý ngành chuyển sang chế độ chia đều tải (nếu vẫn để mặc định cũ).
    id: '2026-11-17-ai-provider-balance',
    sql: `UPDATE system_configs SET value = 'BALANCE' WHERE key IN ('AI_PROVIDER_CHAT', 'AI_PROVIDER_RECOMMEND') AND value = 'GROQ';`,
  },
  {
    // Phân việc AI theo nhà cung cấp: bỏ cấu hình chung AI_CHAT_PROVIDER; llama-3.3-70b của Groq đã chuyển gói
    // doanh nghiệp/ngừng -> mô hình dự phòng mặc định đổi sang openai/gpt-oss-20b.
    id: '2026-11-17-ai-provider-per-task',
    sql: `DELETE FROM system_configs WHERE key = 'AI_CHAT_PROVIDER';
          UPDATE system_configs SET value = 'openai/gpt-oss-20b' WHERE key = 'GROQ_FALLBACK_MODEL' AND value = 'llama-3.3-70b-versatile';`,
  },
  {
    // Mindtek (bot.mindtek.ai) là nhà cung cấp AI thứ 3: đồng hồ đo ghi được lượt gọi Mindtek.
    id: '2026-11-17-ai-provider-mindtek',
    sql: `ALTER TABLE ai_calls DROP CONSTRAINT IF EXISTS ai_calls_provider_check;
          ALTER TABLE ai_calls ADD CONSTRAINT ai_calls_provider_check CHECK (provider IN ('GROQ', 'GEMINI', 'MINDTEK'));`,
  },
  {
    // Bật KB_AUTO_PUBLISH: tài liệu đã tải lên và xử lý xong (READY) nhưng chưa ai bấm Công bố -> đưa vào kho
    // trả lời một lần, để trợ lý dùng được mọi tài liệu đã cập nhật. Bản bị thay thế chuyển ARCHIVED.
    id: '2026-11-17-publish-ready-documents',
    sql: `UPDATE kb_documents o SET status = 'ARCHIVED'
            FROM kb_documents n
           WHERE n.replaces_document_id = o.id AND n.status = 'READY' AND n.chunk_count > 0 AND o.status = 'PUBLISHED';
          UPDATE kb_documents SET status = 'PUBLISHED', published_at = COALESCE(published_at, now())
           WHERE status = 'READY' AND chunk_count > 0;`,
  },
  {
    // Vận hành cho Trường: tài liệu phải qua duyệt, chỉ trả lời tuyển sinh, không gửi câu hỏi sang bên thứ ba,
    // chỉ dùng tài liệu năm hiện hành. Chỉ đổi khi giá trị vẫn là mặc định cũ và CHƯA cán bộ nào sửa (updated_by IS NULL),
    // để không ghi đè lựa chọn Admin đã đưa ra. Tài liệu đã công bố giữ nguyên.
    id: '2026-11-24-safe-defaults-for-production',
    sql: `UPDATE system_configs SET value = 'false'
           WHERE key IN ('KB_AUTO_PUBLISH', 'AI_WEB_GENERAL_ENABLED', 'MINDTEK_ENABLED', 'RAG_ALL_YEARS')
             AND value = 'true' AND updated_by IS NULL;
          DELETE FROM answer_cache;`,
  },
  {
    // Nâng cấp Phòng Tuyển sinh (12/2026):
    //  - Hệ tuyển sinh thành danh mục sửa được (admission_levels) thay cho CHECK cố định 4 hệ.
    //  - Ngành: giới hạn chỉ tiêu nhận hồ sơ, 2 cách tính hỗ trợ học phí, ưu tiên khi gợi ý ngành.
    //  - Lịch hẹn: địa chỉ thường trú, đánh dấu SĐT đã xác thực OTP.
    //  - Câu hỏi gợi ý ngành lưu trong CSDL (nạp 18 câu gốc).
    id: '2026-12-05-admission-office-upgrade',
    sql: `ALTER TABLE majors DROP CONSTRAINT IF EXISTS majors_levels_check;
          ALTER TABLE major_programs DROP CONSTRAINT IF EXISTS major_programs_level_check;
          INSERT INTO admission_levels (code, abbr, short_name, name, education_levels, order_no) VALUES
            ('HE_9_PLUS', 'Hệ 9+', 'Hệ 9+', 'Hệ 9+ (THPT – Cao đẳng)', ARRAY['THCS'], 1),
            ('SO_CAP', 'SC', 'Sơ cấp', 'Sơ cấp – ngắn hạn', ARRAY['THCS', 'THPT', 'HIGHER'], 2),
            ('TRUNG_CAP', 'TC', 'Trung cấp', 'Trung cấp', ARRAY['THCS', 'THPT'], 3),
            ('CAO_DANG', 'CĐ', 'Cao đẳng', 'Cao đẳng / CĐ liên thông', ARRAY['THPT', 'HIGHER'], 4)
          ON CONFLICT (code) DO NOTHING;
          ALTER TABLE major_programs DROP CONSTRAINT IF EXISTS major_programs_level_fk;
          ALTER TABLE major_programs ADD CONSTRAINT major_programs_level_fk FOREIGN KEY (level) REFERENCES admission_levels (code) ON UPDATE CASCADE;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS quota_limit INT CHECK (quota_limit IS NULL OR quota_limit >= 0);
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS quota_warn_at INT CHECK (quota_warn_at IS NULL OR quota_warn_at >= 0);
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS support_mode TEXT NOT NULL DEFAULT 'BY_TUITION';
          ALTER TABLE majors DROP CONSTRAINT IF EXISTS majors_support_mode_check;
          ALTER TABLE majors ADD CONSTRAINT majors_support_mode_check CHECK (support_mode IN ('BY_TUITION', 'CUSTOM'));
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS support_custom TEXT;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS recommend_priority BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS contact_address TEXT;
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS phone_verified BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND'));
          ${SEED_QUESTIONS_SQL}`,
  },
  {
    // Đặt lịch chỉ khi đủ giấy tờ bắt buộc (bật mặc định, Phòng Tuyển sinh tắt được ở Cài đặt).
    // Chuẩn hóa mã giấy tờ: mục do cán bộ thêm trước đây có thể thiếu mã -> thí sinh không tick được khi đặt lịch.
    id: '2026-12-06-booking-require-complete-doc-codes',
    sql: `UPDATE system_configs SET value = 'true', is_public = TRUE WHERE key = 'APPOINTMENT_REQUIRE_COMPLETE';
          UPDATE admission_items SET code = upper(regexp_replace(btrim(code), '[^A-Za-z0-9_]+', '_', 'g'))
           WHERE kind = 'DOC_CHECKLIST' AND code IS NOT NULL AND btrim(code) <> '' AND code !~ '^[A-Z0-9_]{2,40}$';
          UPDATE admission_items SET code = 'GT_' || id
           WHERE kind = 'DOC_CHECKLIST' AND (code IS NULL OR btrim(code) = '' OR code !~ '^[A-Z0-9_]{2,40}$');`,
  },
  {
    // Thẻ cán bộ tư vấn có ảnh (bảng contact_cards tạo trong schema.sql): nhật ký thao tác nhận loại đối tượng mới.
    id: '2026-12-07-contact-cards-audit',
    sql: `ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD'));`,
  },
  {
    // Xác thực 2 lớp (TOTP) cho cán bộ + con trỏ thông báo thay đổi qua Telegram.
    id: '2026-12-06-security-2fa-notify',
    sql: `ALTER TABLE staff ADD COLUMN IF NOT EXISTS totp_secret TEXT;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS totp_pending_secret TEXT;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS totp_recovery_hashes TEXT[] NOT NULL DEFAULT '{}';
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;
          CREATE TABLE IF NOT EXISTS notify_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
          CREATE INDEX IF NOT EXISTS idx_audit_logs_action_time ON audit_logs (action, created_at);`,
  },
  {
    // Xác nhận đăng nhập qua Telegram (thay mã Authenticator): liên kết Telegram từng cán bộ, phiên xác nhận, máy đã nhớ.
    id: '2026-12-06-telegram-login',
    sql: `ALTER TABLE staff ADD COLUMN IF NOT EXISTS telegram_chat_id BIGINT;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS telegram_username TEXT;
          ALTER TABLE staff ADD COLUMN IF NOT EXISTS telegram_linked_at TIMESTAMPTZ;
          CREATE TABLE IF NOT EXISTS telegram_link_codes (
            code_hash TEXT PRIMARY KEY, staff_id BIGINT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
            expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
          CREATE TABLE IF NOT EXISTS login_challenges (
            id UUID PRIMARY KEY, staff_id BIGINT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
            code_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DENIED', 'USED')),
            attempts INT NOT NULL DEFAULT 0, remember BOOLEAN NOT NULL DEFAULT FALSE, ip TEXT, user_agent TEXT,
            telegram_message_id BIGINT, expires_at TIMESTAMPTZ NOT NULL, decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now());
          CREATE INDEX IF NOT EXISTS idx_login_challenges_staff ON login_challenges (staff_id, created_at);
          CREATE TABLE IF NOT EXISTS trusted_devices (
            id BIGSERIAL PRIMARY KEY, staff_id BIGINT NOT NULL REFERENCES staff (id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE, label TEXT, ip TEXT, expires_at TIMESTAMPTZ NOT NULL,
            last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(), created_at TIMESTAMPTZ NOT NULL DEFAULT now());
          CREATE INDEX IF NOT EXISTS idx_trusted_devices_staff ON trusted_devices (staff_id);`,
  },
  {
    // Nhật ký chống sửa: niêm phong chuỗi băm (src/services/auditSeal.js) + CSDL chặn sửa/xóa.
    // actor_ref: bản sao bất biến của actor_id (actor_id bị đặt NULL khi xóa tài khoản – vẫn cho phép).
    id: '2026-12-08-audit-seal',
    sql: `ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_ref BIGINT;
          ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS chain_seq BIGINT;
          ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT;
          ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS hash TEXT;
          UPDATE audit_logs SET actor_ref = actor_id WHERE actor_ref IS NULL AND actor_id IS NOT NULL;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_logs_chain_seq ON audit_logs (chain_seq);
          CREATE INDEX IF NOT EXISTS idx_audit_logs_unsealed ON audit_logs (id) WHERE hash IS NULL;

          CREATE OR REPLACE FUNCTION audit_logs_before_insert() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN
            NEW.actor_ref := COALESCE(NEW.actor_ref, NEW.actor_id);
            RETURN NEW;
          END $f$;

          CREATE OR REPLACE FUNCTION audit_logs_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
          BEGIN
            IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
              RAISE EXCEPTION 'Nhật ký thao tác chỉ được ghi thêm, không được xóa' USING ERRCODE = 'insufficient_privilege';
            END IF;
            IF (NEW.id, NEW.actor_ref, NEW.action, NEW.target_type, NEW.target_id, NEW.reason, NEW.payload, NEW.ip, NEW.created_at)
               IS DISTINCT FROM (OLD.id, OLD.actor_ref, OLD.action, OLD.target_type, OLD.target_id, OLD.reason, OLD.payload, OLD.ip, OLD.created_at)
               OR (NEW.actor_id IS DISTINCT FROM OLD.actor_id AND NEW.actor_id IS NOT NULL)
               OR (OLD.hash IS NOT NULL AND (NEW.hash, NEW.prev_hash, NEW.chain_seq) IS DISTINCT FROM (OLD.hash, OLD.prev_hash, OLD.chain_seq)) THEN
              RAISE EXCEPTION 'Nhật ký thao tác không được sửa' USING ERRCODE = 'insufficient_privilege';
            END IF;
            RETURN NEW;
          END $f$;

          DROP TRIGGER IF EXISTS audit_logs_actor_ref ON audit_logs;
          CREATE TRIGGER audit_logs_actor_ref BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_before_insert();
          DROP TRIGGER IF EXISTS audit_logs_no_update ON audit_logs;
          CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_logs_guard();
          DROP TRIGGER IF EXISTS audit_logs_no_truncate ON audit_logs;
          CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_guard();
          ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check;
          ALTER TABLE jobs ADD CONSTRAINT jobs_type_check CHECK (type IN ('INGEST_DOCUMENT', 'REEMBED_ALL', 'CLASSIFY_MESSAGES',
            'PURGE_OLD_DATA', 'GENERATE_SLOTS', 'APPOINTMENT_NO_SHOW', 'VERIFY_AUDIT'));`,
  },
  {
    // Mã truy cập dịch vụ bên ngoài (Zalo OA) – lưu mã hóa AES-256-GCM, làm mới tự động.
    id: '2026-12-08-integration-tokens',
    sql: `CREATE TABLE IF NOT EXISTS integration_tokens (
            name TEXT PRIMARY KEY, value_enc TEXT NOT NULL DEFAULT '', expires_at TIMESTAMPTZ, last_error TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now());`,
  },
  {
    // Nhắc lịch hẹn hôm trước (Zalo/SMS) – src/services/submission/appointmentReminder.js
    id: '2026-12-08-appointment-reminder',
    sql: `ALTER TABLE appointments ADD COLUMN IF NOT EXISTS remind_status TEXT CHECK (remind_status IN ('SENDING', 'SENT', 'FAILED'));
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS remind_channel TEXT;
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS remind_error TEXT;
          CREATE INDEX IF NOT EXISTS idx_appointments_remind ON appointments (slot_id) WHERE status = 'BOOKED' AND remind_status IS NULL;`,
  },
  {
    // Nâng cấp 12/2026 (bàn giao Phòng Tuyển sinh):
    //  - Ảnh lưu trong CSDL (media_files): ảnh bìa/thư viện ảnh ngành, ảnh tin tức.
    //  - Ngành: giới thiệu chi tiết (điểm nổi bật, chương trình học, cơ sở vật chất, thu nhập khởi điểm, tuyển dụng ngay,
    //    hình thức đào tạo, ảnh) + nội dung học theo hệ (major_programs.study_content).
    //  - Hệ tuyển sinh: hệ học tiếp (next_levels) để vẽ cây lộ trình học tập.
    //  - Tin tức tuyển sinh (news_posts); nội dung chữ của mọi trang công khai (site_contents).
    //  - Tư vấn với cán bộ: hệ tư vấn, số người tối đa, san sẻ tải (contact_cards) + yêu cầu tư vấn gắn cán bộ (handoff_requests).
    id: '2026-12-10-news-cms-consult-roadmap',
    sql: `CREATE TABLE IF NOT EXISTS media_files (
            id BIGSERIAL PRIMARY KEY,
            mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
            data BYTEA NOT NULL CHECK (octet_length(data) BETWEEN 100 AND 819200),
            purpose TEXT NOT NULL DEFAULT 'GENERAL' CHECK (purpose IN ('GENERAL', 'MAJOR', 'NEWS', 'SITE')),
            alt TEXT NOT NULL DEFAULT '' CHECK (char_length(alt) <= 200),
            created_by BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now());
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS highlights JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS curriculum JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS facilities TEXT NOT NULL DEFAULT '';
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS salary_min INT CHECK (salary_min IS NULL OR salary_min >= 0);
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS salary_max INT CHECK (salary_max IS NULL OR salary_max >= 0);
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS job_placement BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS placement_note TEXT NOT NULL DEFAULT '';
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS training_forms TEXT[] NOT NULL DEFAULT ARRAY['FULLTIME']::text[];
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS cover_media_id BIGINT REFERENCES media_files (id) ON DELETE SET NULL;
          ALTER TABLE majors ADD COLUMN IF NOT EXISTS gallery JSONB NOT NULL DEFAULT '[]'::jsonb;
          ALTER TABLE major_programs ADD COLUMN IF NOT EXISTS study_content TEXT;
          ALTER TABLE admission_levels ADD COLUMN IF NOT EXISTS next_levels TEXT[] NOT NULL DEFAULT '{}';
          UPDATE admission_levels SET next_levels = ARRAY['TRUNG_CAP'] WHERE code = 'SO_CAP' AND next_levels = '{}';
          UPDATE admission_levels SET next_levels = ARRAY['CAO_DANG'] WHERE code = 'TRUNG_CAP' AND next_levels = '{}';
          CREATE TABLE IF NOT EXISTS news_posts (
            id BIGSERIAL PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,120}$'),
            title TEXT NOT NULL CHECK (char_length(title) BETWEEN 5 AND 250),
            summary TEXT NOT NULL DEFAULT '' CHECK (char_length(summary) <= 600),
            body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 30000),
            category TEXT NOT NULL DEFAULT 'TUYEN_SINH' CHECK (category IN ('TUYEN_SINH', 'THONG_BAO', 'SU_KIEN', 'HUONG_NGHIEP', 'HOC_BONG')),
            cover_media_id BIGINT REFERENCES media_files (id) ON DELETE SET NULL,
            is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
            status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'HIDDEN')),
            published_at TIMESTAMPTZ,
            author_id BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            views INT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
          CREATE INDEX IF NOT EXISTS idx_news_public ON news_posts (status, is_pinned DESC, published_at DESC);
          DROP TRIGGER IF EXISTS trg_news_posts_updated_at ON news_posts;
          CREATE TRIGGER trg_news_posts_updated_at BEFORE UPDATE ON news_posts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
          CREATE TABLE IF NOT EXISTS site_contents (
            key TEXT PRIMARY KEY CHECK (key ~ '^[a-z0-9_.-]{2,80}$'),
            value TEXT NOT NULL CHECK (char_length(value) <= 20000),
            updated_by BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
          ALTER TABLE contact_cards ADD COLUMN IF NOT EXISTS consult_enabled BOOLEAN NOT NULL DEFAULT TRUE;
          ALTER TABLE contact_cards ADD COLUMN IF NOT EXISTS consult_levels TEXT[] NOT NULL DEFAULT '{}';
          ALTER TABLE contact_cards ADD COLUMN IF NOT EXISTS consult_capacity INT NOT NULL DEFAULT 20 CHECK (consult_capacity BETWEEN 0 AND 10000);
          ALTER TABLE contact_cards ADD COLUMN IF NOT EXISTS consult_share BOOLEAN NOT NULL DEFAULT TRUE;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'CHAT';
          ALTER TABLE handoff_requests DROP CONSTRAINT IF EXISTS handoff_requests_channel_check;
          ALTER TABLE handoff_requests ADD CONSTRAINT handoff_requests_channel_check CHECK (channel IN ('CHAT', 'CONTACT', 'RECOMMEND'));
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS contact_card_id BIGINT REFERENCES contact_cards (id) ON DELETE SET NULL;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS requested_card_id BIGINT REFERENCES contact_cards (id) ON DELETE SET NULL;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS level TEXT;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS major_code TEXT REFERENCES majors (code) ON DELETE SET NULL ON UPDATE CASCADE;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS assign_note TEXT;
          CREATE INDEX IF NOT EXISTS idx_handoff_card_open ON handoff_requests (contact_card_id) WHERE status IN ('NEW', 'ASSIGNED');
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA'));`,
  },
  {
    // Sơ đồ lộ trình cấu hình được (Quản trị › Lộ trình học tập): ghi chú hiện trên nút của hệ, thời gian hiển thị,
    // hệ nào nối lên "Liên thông Đại học" (trước đây đoán theo tên hệ).
    id: '2026-12-10b-roadmap-config',
    sql: `ALTER TABLE admission_levels ADD COLUMN IF NOT EXISTS roadmap_note TEXT NOT NULL DEFAULT '';
          ALTER TABLE admission_levels ADD COLUMN IF NOT EXISTS roadmap_duration TEXT NOT NULL DEFAULT '';
          ALTER TABLE admission_levels ADD COLUMN IF NOT EXISTS university_path BOOLEAN NOT NULL DEFAULT FALSE;
          UPDATE admission_levels SET university_path = TRUE WHERE code IN ('CAO_DANG', 'HE_9_PLUS');`,
  },
  {
    // Đăng ký xét tuyển trực tuyến: chỉ thông tin liên hệ + nguyện vọng (không nhận ảnh, CCCD, giấy tờ).
    id: '2026-12-10c-online-registrations',
    sql: `CREATE TABLE IF NOT EXISTS online_registrations (
            id              BIGSERIAL PRIMARY KEY,
            code            TEXT NOT NULL UNIQUE,
            full_name       TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 1 AND 100),
            phone           TEXT NOT NULL,
            phone_verified  BOOLEAN NOT NULL DEFAULT FALSE,
            email           TEXT,
            address         TEXT,
            wishes          JSONB NOT NULL DEFAULT '[]'::jsonb,
            status          TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'CONTACTED', 'CONFIRMED', 'CANCELLED')),
            staff_note      TEXT NOT NULL DEFAULT '',
            handled_by      BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            handled_at      TIMESTAMPTZ,
            consent         BOOLEAN NOT NULL,
            visitor_hash    TEXT,
            admission_year  TEXT,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_registrations_status ON online_registrations (status, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_registrations_phone ON online_registrations (phone);
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA', 'REGISTRATION'));`,
  },
  {
    // Lưu trữ đầy đủ: lịch sử mọi lần sửa/xóa nội dung (khôi phục được), nhật ký tin Zalo/SMS đã gửi,
    // lịch sử xử lý đăng ký xét tuyển và câu hỏi chờ cán bộ, nguồn thí sinh biết tới trang.
    id: '2026-12-11-luu-tru-day-du',
    sql: `CREATE TABLE IF NOT EXISTS data_revisions (
            id          BIGSERIAL PRIMARY KEY,
            table_name  TEXT NOT NULL,
            row_key     TEXT NOT NULL,
            op          TEXT NOT NULL CHECK (op IN ('UPDATE', 'DELETE')),
            old_data    JSONB NOT NULL,
            changed     TEXT[] NOT NULL DEFAULT '{}',
            created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_data_revisions_row ON data_revisions (table_name, row_key, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_data_revisions_time ON data_revisions (created_at DESC);
          -- Trước mỗi lần sửa/xóa: chép bản cũ sang data_revisions. Tham số: cột khóa, các cột bỏ qua (bộ đếm, vector…).
          -- Sửa mà chỉ đổi cột bỏ qua/updated_at (vd. tăng lượt xem tin) thì không ghi.
          CREATE OR REPLACE FUNCTION hht_keep_revision() RETURNS trigger LANGUAGE plpgsql AS $fn$
          DECLARE
            ign TEXT[] := array_remove(string_to_array(coalesce(TG_ARGV[1], ''), ','), '') || ARRAY['updated_at'];
            o JSONB := to_jsonb(OLD) - ign;
            n JSONB;
            diff TEXT[] := '{}';
          BEGIN
            IF TG_OP = 'UPDATE' THEN
              n := to_jsonb(NEW) - ign;
              IF o = n THEN RETURN NEW; END IF;
              SELECT coalesce(array_agg(k ORDER BY k), '{}') INTO diff FROM jsonb_object_keys(o) k WHERE o -> k IS DISTINCT FROM n -> k;
            END IF;
            INSERT INTO data_revisions (table_name, row_key, op, old_data, changed)
            VALUES (TG_TABLE_NAME, to_jsonb(OLD) ->> TG_ARGV[0], TG_OP, o, diff);
            RETURN NULL;
          END $fn$;
          DROP TRIGGER IF EXISTS trg_rev_majors ON majors;
          CREATE TRIGGER trg_rev_majors AFTER UPDATE OR DELETE ON majors FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('code', '');
          DROP TRIGGER IF EXISTS trg_rev_major_programs ON major_programs;
          CREATE TRIGGER trg_rev_major_programs AFTER UPDATE OR DELETE ON major_programs FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          DROP TRIGGER IF EXISTS trg_rev_admission_levels ON admission_levels;
          CREATE TRIGGER trg_rev_admission_levels AFTER UPDATE OR DELETE ON admission_levels FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('code', '');
          DROP TRIGGER IF EXISTS trg_rev_admission_items ON admission_items;
          CREATE TRIGGER trg_rev_admission_items AFTER UPDATE OR DELETE ON admission_items FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          DROP TRIGGER IF EXISTS trg_rev_enrollment_fee_items ON enrollment_fee_items;
          CREATE TRIGGER trg_rev_enrollment_fee_items AFTER UPDATE OR DELETE ON enrollment_fee_items FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          DROP TRIGGER IF EXISTS trg_rev_faq_entries ON faq_entries;
          CREATE TRIGGER trg_rev_faq_entries AFTER UPDATE OR DELETE ON faq_entries FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', 'embedding,embedding_model,match_text_norm');
          DROP TRIGGER IF EXISTS trg_rev_news_posts ON news_posts;
          CREATE TRIGGER trg_rev_news_posts AFTER UPDATE OR DELETE ON news_posts FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', 'views');
          DROP TRIGGER IF EXISTS trg_rev_site_contents ON site_contents;
          CREATE TRIGGER trg_rev_site_contents AFTER UPDATE OR DELETE ON site_contents FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('key', '');
          DROP TRIGGER IF EXISTS trg_rev_contact_cards ON contact_cards;
          CREATE TRIGGER trg_rev_contact_cards AFTER UPDATE OR DELETE ON contact_cards FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          DROP TRIGGER IF EXISTS trg_rev_recommend_questions ON recommend_questions;
          CREATE TRIGGER trg_rev_recommend_questions AFTER UPDATE OR DELETE ON recommend_questions FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          DROP TRIGGER IF EXISTS trg_rev_holidays ON holidays;
          CREATE TRIGGER trg_rev_holidays AFTER UPDATE OR DELETE ON holidays FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('day', '');

          CREATE TABLE IF NOT EXISTS outbound_messages (
            id               BIGSERIAL PRIMARY KEY,
            channel          TEXT NOT NULL CHECK (channel IN ('ZALO', 'SMS')),
            purpose          TEXT NOT NULL,
            phone            TEXT,
            template_id      TEXT,
            status           TEXT NOT NULL CHECK (status IN ('SENT', 'FAILED')),
            provider_msg_id  TEXT,
            error            TEXT,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_outbound_messages_time ON outbound_messages (created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_outbound_messages_phone ON outbound_messages (phone, created_at DESC);

          CREATE TABLE IF NOT EXISTS registration_history (
            id               BIGSERIAL PRIMARY KEY,
            registration_id  BIGINT NOT NULL REFERENCES online_registrations (id) ON DELETE CASCADE,
            from_status      TEXT,
            to_status        TEXT NOT NULL,
            actor_id         BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            note             TEXT,
            wishes           JSONB,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_registration_history_reg ON registration_history (registration_id, created_at);
          ALTER TABLE online_registrations ADD COLUMN IF NOT EXISTS source TEXT;
          ALTER TABLE online_registrations ADD COLUMN IF NOT EXISTS landing_page TEXT;
          ALTER TABLE appointments ADD COLUMN IF NOT EXISTS source TEXT;
          ALTER TABLE handoff_requests ADD COLUMN IF NOT EXISTS source TEXT;

          CREATE TABLE IF NOT EXISTS handoff_history (
            id           BIGSERIAL PRIMARY KEY,
            handoff_id   BIGINT NOT NULL REFERENCES handoff_requests (id) ON DELETE CASCADE,
            from_status  TEXT,
            to_status    TEXT NOT NULL,
            from_staff   BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            to_staff     BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            note         TEXT,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_handoff_history_req ON handoff_history (handoff_id, created_at);
          -- Mỗi lần đổi trạng thái hoặc đổi người nhận câu hỏi chờ cán bộ: ghi một dòng (kể cả tự san sẻ tải).
          CREATE OR REPLACE FUNCTION hht_handoff_history() RETURNS trigger LANGUAGE plpgsql AS $fn$
          BEGIN
            IF TG_OP = 'INSERT' THEN
              INSERT INTO handoff_history (handoff_id, to_status, to_staff, note) VALUES (NEW.id, NEW.status, NEW.assigned_to, NEW.assign_note);
            ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
              INSERT INTO handoff_history (handoff_id, from_status, to_status, from_staff, to_staff, note)
              VALUES (NEW.id, OLD.status, NEW.status, OLD.assigned_to, NEW.assigned_to,
                      CASE WHEN NEW.assign_note IS DISTINCT FROM OLD.assign_note THEN NEW.assign_note END);
            END IF;
            RETURN NULL;
          END $fn$;
          DROP TRIGGER IF EXISTS trg_handoff_history ON handoff_requests;
          CREATE TRIGGER trg_handoff_history AFTER INSERT OR UPDATE ON handoff_requests FOR EACH ROW EXECUTE FUNCTION hht_handoff_history();
          INSERT INTO handoff_history (handoff_id, to_status, to_staff, note, created_at)
            SELECT h.id, h.status, h.assigned_to, 'Trạng thái lúc bắt đầu lưu lịch sử', h.updated_at FROM handoff_requests h
             WHERE NOT EXISTS (SELECT 1 FROM handoff_history x WHERE x.handoff_id = h.id);
          INSERT INTO registration_history (registration_id, to_status, actor_id, wishes, note, created_at)
            SELECT r.id, r.status, r.handled_by, r.wishes, 'Trạng thái lúc bắt đầu lưu lịch sử', r.updated_at FROM online_registrations r
             WHERE NOT EXISTS (SELECT 1 FROM registration_history x WHERE x.registration_id = r.id);`,
  },
  {
    // Sửa lỗi Phòng Tuyển sinh báo (PM_web.xlsx):
    //  - hỗ trợ học phí áp dụng cho từng hệ (vd. CĐ được giảm, Liên thông không) -> majors.support_levels (rỗng = mọi hệ);
    //  - đổi được mã ngành: lịch hẹn, mục hồ sơ đi theo mã mới (ON UPDATE CASCADE);
    //  - thêm hệ Cao đẳng liên thông, Trung học nghề và đối tượng hồ sơ tương ứng.
    id: '2026-12-11b-sua-loi-phong-tuyen-sinh',
    sql: `ALTER TABLE majors ADD COLUMN IF NOT EXISTS support_levels TEXT[] NOT NULL DEFAULT '{}';
          ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_major_code_fkey;
          ALTER TABLE appointments ADD CONSTRAINT appointments_major_code_fkey FOREIGN KEY (major_code) REFERENCES majors (code) ON DELETE SET NULL ON UPDATE CASCADE;
          ALTER TABLE admission_items DROP CONSTRAINT IF EXISTS admission_items_major_code_fkey;
          ALTER TABLE admission_items ADD CONSTRAINT admission_items_major_code_fkey FOREIGN KEY (major_code) REFERENCES majors (code) ON DELETE SET NULL ON UPDATE CASCADE;
          ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_audience_check;
          ALTER TABLE appointments ADD CONSTRAINT appointments_audience_check CHECK (audience IN ('CHINH_QUY', 'HE_9_PLUS', 'BO_DOI', 'LIEN_THONG', 'TRUNG_HOC_NGHE'));
          INSERT INTO admission_levels (code, abbr, short_name, name, description, education_levels, order_no, university_path)
            SELECT 'CAO_DANG_LIEN_THONG', 'CĐLT', 'Liên thông', 'Cao đẳng liên thông',
                   'Dành cho người đã có bằng Trung cấp (hoặc Cao đẳng ngành khác) học lên Cao đẳng, thời gian khoảng 1–1,5 năm.',
                   ARRAY['HIGHER'], 5, TRUE
             WHERE NOT EXISTS (SELECT 1 FROM admission_levels WHERE upper(abbr) IN ('CĐLT', 'CDLT', 'LT') OR lower(short_name) LIKE '%liên thông%' OR lower(name) = 'cao đẳng liên thông');
          INSERT INTO admission_levels (code, abbr, short_name, name, description, education_levels, order_no)
            SELECT 'TRUNG_HOC_NGHE', 'THN', 'Trung học nghề', 'Trung học nghề',
                   'Dành cho học sinh tốt nghiệp THCS: học văn hóa trung học phổ thông kết hợp học nghề.',
                   ARRAY['THCS'], 6
             WHERE NOT EXISTS (SELECT 1 FROM admission_levels WHERE upper(abbr) = 'THN' OR lower(short_name) LIKE '%trung học nghề%');
          UPDATE admission_levels SET name = 'Cao đẳng' WHERE code = 'CAO_DANG' AND name = 'Cao đẳng / CĐ liên thông'
             AND EXISTS (SELECT 1 FROM admission_levels WHERE code <> 'CAO_DANG' AND lower(short_name) LIKE '%liên thông%');
          -- Phòng Tuyển sinh: ngành Cơ điện tử chuyển từ khoa Công nghệ Cơ khí sang khoa Kỹ thuật Điện – Điện tử.
          UPDATE majors SET faculty = 'Kỹ thuật Điện – Điện tử' WHERE code = '6520263' AND faculty = 'Công nghệ Cơ khí'
             AND EXISTS (SELECT 1 FROM majors WHERE faculty = 'Kỹ thuật Điện – Điện tử');
          -- Dữ liệu mẫu chỉ nạp MỘT lần: ngành/hỏi đáp Phòng Tuyển sinh đã xóa hoặc đổi mã không tự hiện lại khi khởi động.
          INSERT INTO schema_migrations (id) SELECT 'seed-initial-done' WHERE EXISTS (SELECT 1 FROM majors) ON CONFLICT DO NOTHING;`,
  },
  {
    // Nhập liệu AI: mỗi lần tải file/dán bảng/gõ yêu cầu là một lô; giữ bảng gốc, cách ghép cột, lựa chọn và kết quả nạp từng dòng.
    id: '2026-12-11c-nhap-lieu-ai',
    sql: `CREATE TABLE IF NOT EXISTS import_batches (
            id             BIGSERIAL PRIMARY KEY,
            title          TEXT NOT NULL,
            source         TEXT NOT NULL CHECK (source IN ('FILE', 'PASTE', 'COMMAND')),
            status         TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PARTIAL', 'APPLIED', 'DISCARDED')),
            sheets         JSONB NOT NULL,
            tables         JSONB NOT NULL,
            row_state      JSONB NOT NULL DEFAULT '{}'::jsonb,
            warnings       JSONB NOT NULL DEFAULT '[]'::jsonb,
            applied_count  INT NOT NULL DEFAULT 0,
            created_by     BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
            applied_at     TIMESTAMPTZ
          );
          CREATE INDEX IF NOT EXISTS idx_import_batches_time ON import_batches (created_at DESC);
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA', 'REGISTRATION', 'IMPORT'));`,
  },
  {
    // Sơ đồ lộ trình kiểu "Lợi ích học hệ 9+": mỗi hệ có các mốc theo năm học (tuổi 15 -> 17 nhận bằng TC -> 18 THPT -> 19 CĐ -> 20 ĐH).
    id: '2026-12-11d-roadmap-steps',
    sql: `ALTER TABLE admission_levels ADD COLUMN IF NOT EXISTS roadmap_steps JSONB NOT NULL DEFAULT '[]'::jsonb;
          UPDATE admission_levels SET roadmap_steps = '[{"years":2,"text":"Nhận bằng Trung cấp"},{"years":3,"text":"Thi & nhận bằng tốt nghiệp THPT"},{"years":4,"text":"Nhận bằng Cao đẳng chính quy"},{"years":5,"text":"Nhận bằng Đại học (liên thông)"}]'::jsonb
           WHERE code = 'HE_9_PLUS' AND roadmap_steps = '[]'::jsonb;
          UPDATE admission_levels SET roadmap_steps = '[{"years":2,"text":"Nhận bằng Trung cấp"}]'::jsonb WHERE code = 'TRUNG_CAP' AND roadmap_steps = '[]'::jsonb;
          UPDATE admission_levels SET roadmap_steps = '[{"years":3,"text":"Nhận bằng Cao đẳng chính quy"}]'::jsonb WHERE code = 'CAO_DANG' AND roadmap_steps = '[]'::jsonb;
          UPDATE admission_levels SET roadmap_steps = '[{"years":1,"text":"Nhận bằng Cao đẳng"}]'::jsonb WHERE code = 'CAO_DANG_LIEN_THONG' AND roadmap_steps = '[]'::jsonb;`,
  },
  {
    // Điểm học tập (không bắt buộc) để đánh giá thí sinh tiềm năng; thí sinh tiềm năng (CRM); Ngày hội tư vấn / tham quan Trường.
    id: '2026-12-12-tiem-nang-su-kien',
    sql: `ALTER TABLE appointments ADD COLUMN IF NOT EXISTS academic_score NUMERIC(4,2);
          ALTER TABLE online_registrations ADD COLUMN IF NOT EXISTS academic_score NUMERIC(4,2);
          ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_academic_score_check;
          ALTER TABLE appointments ADD CONSTRAINT appointments_academic_score_check CHECK (academic_score IS NULL OR academic_score BETWEEN 0 AND 10);
          ALTER TABLE online_registrations DROP CONSTRAINT IF EXISTS online_registrations_academic_score_check;
          ALTER TABLE online_registrations ADD CONSTRAINT online_registrations_academic_score_check CHECK (academic_score IS NULL OR academic_score BETWEEN 0 AND 10);

          CREATE TABLE IF NOT EXISTS prospects (
            phone            TEXT PRIMARY KEY,
            stage            TEXT NOT NULL DEFAULT 'NEW' CHECK (stage IN ('NEW', 'CONTACTED', 'INTERESTED', 'REGISTERED', 'ENROLLED', 'LOST')),
            note             TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 2000),
            assigned_to      BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            last_contact_at  TIMESTAMPTZ,
            updated_by       BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_prospects_stage ON prospects (stage);
          ALTER TABLE jobs DROP CONSTRAINT IF EXISTS jobs_type_check;
          ALTER TABLE jobs ADD CONSTRAINT jobs_type_check CHECK (type IN ('INGEST_DOCUMENT', 'REEMBED_ALL', 'CLASSIFY_MESSAGES',
            'PURGE_OLD_DATA', 'GENERATE_SLOTS', 'APPOINTMENT_NO_SHOW', 'VERIFY_AUDIT', 'BACKUP_DATA', 'WEEKLY_REPORT'));

          CREATE TABLE IF NOT EXISTS admission_events (
            id           BIGSERIAL PRIMARY KEY,
            title        TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 200),
            kind         TEXT NOT NULL DEFAULT 'OPEN_DAY' CHECK (kind IN ('OPEN_DAY', 'CAMPUS_TOUR', 'ONLINE', 'OTHER')),
            description  TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
            location     TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 300),
            starts_at    TIMESTAMPTZ NOT NULL,
            ends_at      TIMESTAMPTZ,
            capacity     INT CHECK (capacity IS NULL OR capacity > 0),
            status       TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED')),
            created_by   BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS idx_admission_events_time ON admission_events (status, starts_at);
          CREATE TABLE IF NOT EXISTS event_registrations (
            id           BIGSERIAL PRIMARY KEY,
            event_id     BIGINT NOT NULL REFERENCES admission_events (id) ON DELETE CASCADE,
            full_name    TEXT CHECK (full_name IS NULL OR char_length(full_name) BETWEEN 1 AND 100),
            phone        TEXT,
            email        TEXT,
            guests       INT NOT NULL DEFAULT 1 CHECK (guests BETWEEN 1 AND 5),
            status       TEXT NOT NULL DEFAULT 'REGISTERED' CHECK (status IN ('REGISTERED', 'ATTENDED', 'CANCELLED')),
            consent      BOOLEAN NOT NULL DEFAULT TRUE,
            reminded_at  TIMESTAMPTZ,
            source       TEXT,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            UNIQUE (event_id, phone)
          );
          CREATE INDEX IF NOT EXISTS idx_event_registrations_event ON event_registrations (event_id, status);
          DROP TRIGGER IF EXISTS trg_rev_admission_events ON admission_events;
          CREATE TRIGGER trg_rev_admission_events AFTER UPDATE OR DELETE ON admission_events FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');

          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA', 'REGISTRATION', 'IMPORT', 'PROSPECT', 'EVENT', 'BACKUP', 'REVISION'));`,
  },
  {
    // Hồ sơ khoa đào tạo: thông tin chung, ban chủ nhiệm/giảng viên (có ảnh), chức năng, định hướng, ảnh – hiện ở trang ngành (tab "Về khoa") và trang khoa.
    id: '2026-12-12b-ho-so-khoa',
    sql: `CREATE TABLE IF NOT EXISTS faculty_profiles (
            name            TEXT PRIMARY KEY CHECK (char_length(name) BETWEEN 2 AND 100),
            founded         TEXT NOT NULL DEFAULT '' CHECK (char_length(founded) <= 60),
            location        TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 300),
            phone           TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 40),
            email           TEXT NOT NULL DEFAULT '' CHECK (char_length(email) <= 120),
            website_url     TEXT NOT NULL DEFAULT '' CHECK (char_length(website_url) <= 300),
            intro           TEXT NOT NULL DEFAULT '' CHECK (char_length(intro) <= 4000),
            orientations    JSONB NOT NULL DEFAULT '[]',
            achievements    JSONB NOT NULL DEFAULT '[]',
            people          JSONB NOT NULL DEFAULT '[]',
            cover_media_id  BIGINT REFERENCES media_files (id) ON DELETE SET NULL,
            gallery         JSONB NOT NULL DEFAULT '[]',
            updated_by      BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          DROP TRIGGER IF EXISTS trg_rev_faculty_profiles ON faculty_profiles;
          CREATE TRIGGER trg_rev_faculty_profiles AFTER UPDATE OR DELETE ON faculty_profiles FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('name', '');
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA', 'REGISTRATION', 'IMPORT', 'PROSPECT', 'EVENT', 'BACKUP', 'REVISION', 'FACULTY'));
          -- Khoa CNTT: theo trang giới thiệu khoa trên website trường (Phòng Tuyển sinh cung cấp); ảnh do khoa tải lên sau.
          INSERT INTO faculty_profiles (name, founded, location, phone, email, intro, orientations, people)
          SELECT 'Công nghệ thông tin', '25/06/2009', 'Tầng 3, nhà A, Trường Cao đẳng Công nghệ cao Hà Nội, Phường Tây Mỗ, Quận Nam Từ Liêm, TP Hà Nội',
                 '0243 765 3893', 'cntt@hht.edu.vn',
                 'Khoa Công nghệ thông tin thuộc Trường Cao đẳng Công nghệ cao Hà Nội là đơn vị đào tạo nguồn nhân lực CNTT chất lượng cao, tay nghề vững, hướng tới chuẩn khu vực và quốc tế.',
                 '["Mọi nỗ lực của khoa nhằm nâng cao chất lượng đào tạo nghề.","Sinh viên sau khi tốt nghiệp có đủ kỹ năng đáp ứng tốt nhu cầu thực tế và xã hội.","Không ngừng đào tạo và tự đào tạo đội ngũ cán bộ giảng viên có trình độ và năng lực giỏi đáp ứng yêu cầu đào tạo.","Mở các nghề phù hợp với nhu cầu thực tế.","Phát triển một số nghề đạt chuẩn khu vực và quốc tế.","Tham gia và đoạt giải cao tại các hội thi tay nghề quốc gia, quốc tế.","Mở các khóa đào tạo ngắn hạn (3, 6, 12 tháng) trong lĩnh vực CNTT.","Mở các khóa học nâng cao kĩ năng nghề.","Tổ chức thi, ôn luyện cấp chứng chỉ Tin học theo chuẩn quốc tế ICDL."]'::jsonb,
                 '[{"group":"LEADER","title":"Trưởng khoa","name":"TS Kiều Thành Chung","photoPath":"/img/team/kieu-thanh-chung.jpg"},{"group":"LEADER","title":"Phó trưởng khoa","name":"ThS Phạm Quang Hiển"}]'::jsonb
          ON CONFLICT (name) DO NOTHING;`,
  },
  {
    // Mã QR theo kênh (tờ rơi, băng rôn, Facebook…) + vé QR điểm danh sự kiện.
    id: '2026-12-12c-qr-kenh-ve-su-kien',
    sql: `CREATE TABLE IF NOT EXISTS tracking_links (
            id           BIGSERIAL PRIMARY KEY,
            code         TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,35}$'),
            name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
            channel      TEXT NOT NULL DEFAULT 'OTHER' CHECK (channel IN ('FLYER', 'BANNER', 'FACEBOOK', 'ZALO', 'TIKTOK', 'SCHOOL', 'EVENT', 'OTHER')),
            target_path  TEXT NOT NULL DEFAULT '/' CHECK (char_length(target_path) BETWEEN 1 AND 200),
            note         TEXT NOT NULL DEFAULT '',
            is_active    BOOLEAN NOT NULL DEFAULT TRUE,
            scans        INT NOT NULL DEFAULT 0,
            last_scan_at TIMESTAMPTZ,
            created_by   BIGINT REFERENCES staff (id) ON DELETE SET NULL,
            created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE TABLE IF NOT EXISTS tracking_link_daily (
            link_id  BIGINT NOT NULL REFERENCES tracking_links (id) ON DELETE CASCADE,
            day      DATE NOT NULL,
            scans    INT NOT NULL DEFAULT 0,
            PRIMARY KEY (link_id, day)
          );
          DROP TRIGGER IF EXISTS trg_rev_tracking_links ON tracking_links;
          CREATE TRIGGER trg_rev_tracking_links AFTER UPDATE OR DELETE ON tracking_links FOR EACH ROW EXECUTE FUNCTION hht_keep_revision('id', '');
          ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS ticket_code TEXT;
          ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
          ALTER TABLE event_registrations ADD COLUMN IF NOT EXISTS checked_in_by BIGINT REFERENCES staff (id) ON DELETE SET NULL;
          UPDATE event_registrations SET ticket_code = 'SK-' || upper(substr(md5(random()::text || id::text), 1, 4)) || '-' || upper(substr(md5(id::text || random()::text), 1, 4))
           WHERE ticket_code IS NULL;
          CREATE UNIQUE INDEX IF NOT EXISTS idx_event_registrations_ticket ON event_registrations (ticket_code);
          ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS audit_logs_target_type_check;
          ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_target_type_check CHECK (target_type IN ('KB_DOCUMENT', 'FAQ', 'MAJOR',
            'HANDOFF', 'CONFIG', 'STAFF', 'SYSTEM', 'APPOINTMENT', 'ADMISSION_ITEM', 'AI', 'AI_KEY', 'LEVEL', 'FEE', 'RECOMMEND', 'CONTACT_CARD',
            'NEWS', 'SITE_CONTENT', 'MEDIA', 'REGISTRATION', 'IMPORT', 'PROSPECT', 'EVENT', 'BACKUP', 'REVISION', 'FACULTY', 'TRACKING_LINK'));`,
  },
];

async function upsertConfigDefaults(c) {
  for (const d of CONFIG_DEFAULTS) {
    await c.query(
      `INSERT INTO system_configs (key, value, value_type, min_bound, max_bound, description, is_public)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value_type = EXCLUDED.value_type, min_bound = EXCLUDED.min_bound,
         max_bound = EXCLUDED.max_bound, description = EXCLUDED.description, is_public = EXCLUDED.is_public
       WHERE (system_configs.value_type, system_configs.min_bound, system_configs.max_bound, system_configs.description, system_configs.is_public)
             IS DISTINCT FROM (EXCLUDED.value_type, EXCLUDED.min_bound, EXCLUDED.max_bound, EXCLUDED.description, EXCLUDED.is_public)`,
      [d.key, d.value, d.type, d.min, d.max, d.description, d.isPublic],
    );
  }
}

async function ensureInitialAdmin(c, logger) {
  const { rows } = await c.query("SELECT COUNT(*)::int AS n FROM staff WHERE role = 'SUPER_ADMIN'");
  if (rows[0].n > 0) return;
  if (!env.ADMIN_INITIAL_PASSWORD) {
    logger.warn('[migrate] Chưa có quản trị viên. Đặt ADMIN_INITIAL_PASSWORD trong .env rồi khởi động lại (hoặc chạy scripts/reset-admin-password.js).');
    return;
  }
  // Mật khẩu yếu: KHÔNG làm sập khởi động (máy chủ vẫn phục vụ thí sinh), chỉ bỏ qua việc tạo admin.
  try {
    assertStrongPassword(env.ADMIN_INITIAL_PASSWORD, env.ADMIN_INITIAL_USERNAME);
  } catch (err) {
    logger.warn(`[migrate] Chưa tạo quản trị viên: ADMIN_INITIAL_PASSWORD không hợp lệ (${err.message}). `
      + 'Đặt mật khẩu ≥10 ký tự, có cả chữ và số, không chứa tên đăng nhập, rồi khởi động lại.');
    return;
  }
  await c.query(
    `INSERT INTO staff (username, password_hash, full_name, role, must_change_password)
     VALUES (?, ?, 'Quản trị hệ thống', 'SUPER_ADMIN', TRUE) ON CONFLICT (username) DO NOTHING`,
    [env.ADMIN_INITIAL_USERNAME, await bcrypt.hash(env.ADMIN_INITIAL_PASSWORD, 12)],
  );
  logger.info(`[migrate] Đã tạo quản trị viên "${env.ADMIN_INITIAL_USERNAME}" (phải đổi mật khẩu lần đầu).`);
}

/**
 * Chuyển nhóm liên hệ "Hotline tuyển sinh" (mỗi cô/thầy một dòng chữ) sang thẻ cán bộ tư vấn có ảnh.
 * Chạy SAU seed (CSDL mới: seed vừa tạo các dòng này) và chỉ một lần; dòng cũ được ẩn (không xóa) để
 * --refresh-seed không làm hiện trùng (seed refresh không đụng is_active).
 */
const CONTACT_CARDS_IMPORT_ID = 'contact-cards-import-v1';
async function importContactCards(c, logger) {
  const { rows: done } = await c.query('SELECT 1 FROM schema_migrations WHERE id = ?', [CONTACT_CARDS_IMPORT_ID]);
  if (done.length) return;
  const { rowCount } = await c.query(
    `INSERT INTO contact_cards (full_name, phone, order_no)
     SELECT left(btrim(title), 80),
            CASE WHEN regexp_replace(split_part(detail, ';', 1), '[^0-9]', '', 'g') ~ '^0[0-9]{9}$'
                 THEN regexp_replace(split_part(detail, ';', 1), '[^0-9]', '', 'g') END,
            row_number() OVER (ORDER BY order_no, id)
       FROM admission_items
      WHERE kind = 'CONTACT' AND is_active AND lower(btrim(audience)) = 'hotline tuyển sinh' AND char_length(btrim(title)) >= 2`,
  );
  await c.query(`UPDATE admission_items SET is_active = FALSE WHERE kind = 'CONTACT' AND is_active AND lower(btrim(audience)) = 'hotline tuyển sinh'`);
  await c.query('INSERT INTO schema_migrations (id) VALUES (?) ON CONFLICT DO NOTHING', [CONTACT_CARDS_IMPORT_ID]);
  if (rowCount) logger.info(`[migrate] đã chuyển ${rowCount} cán bộ tư vấn sang thẻ liên hệ có ảnh`);
}

async function runMigrations(db, { logger = console, seed = true, refreshSeed = false } = {}) {
  await db.withTransaction(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext(?))', [MIGRATION_LOCK_KEY]);
    await c.raw(fs.readFileSync(SCHEMA_FILE, 'utf8'));
    await upsertConfigDefaults(c);
    for (const m of MIGRATIONS) {
      const { rows } = await c.query('SELECT 1 FROM schema_migrations WHERE id = ?', [m.id]);
      if (rows.length) continue;
      await c.raw(m.sql);
      await c.query('INSERT INTO schema_migrations (id) VALUES (?) ON CONFLICT DO NOTHING', [m.id]);
      logger.info(`[migrate] áp dụng ${m.id}`);
    }
    // Dữ liệu mẫu (db/seed) chỉ nạp vào CSDL mới (hoặc khi chạy --refresh-seed). Trước đây mỗi lần khởi động đều chèn lại,
    // nên ngành đã xóa/đổi mã tự hiện lại và báo "trùng mã ngành".
    if (seed) {
      const { rows: seeded } = await c.query("SELECT 1 FROM schema_migrations WHERE id = 'seed-initial-done'");
      if (!seeded.length || refreshSeed) {
        await seedAll(c, { refresh: refreshSeed });
        await c.query("INSERT INTO schema_migrations (id) VALUES ('seed-initial-done') ON CONFLICT DO NOTHING");
      } else {
        await majorProgramRepository.backfillMissing(c);
      }
    }
    await importContactCards(c, logger);
    await ensureInitialAdmin(c, logger);
  });
}

if (require.main === module) {
  const { getDb } = require('../config/db');
  const db = getDb();
  // --refresh-seed: ghi đè FAQ/ngành/mục cẩm nang bằng dữ liệu db/seed mới nhất (dùng sau khi nhập lại Excel)
  const refreshSeed = process.argv.includes('--refresh-seed');
  runMigrations(db, { refreshSeed }).then(() => { console.log(refreshSeed ? '[migrate] xong (đã cập nhật dữ liệu tuyển sinh từ db/seed)' : '[migrate] xong'); return db.end(); })
    .catch((err) => { console.error('[migrate] lỗi:', err); process.exit(1); });
}

module.exports = { runMigrations, MIGRATIONS };
