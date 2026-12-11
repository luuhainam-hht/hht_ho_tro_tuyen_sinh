'use strict';
/**
 * Nguồn DUY NHẤT của danh sách tham số nghiệp vụ. runMigrations upsert metadata mỗi lần khởi động
 * (ON CONFLICT chỉ cập nhật kiểu/biên/mô tả, không ghi đè giá trị Admin đã sửa).
 * Vì sao: bản gốc phải khai báo ở cả schema.sql lẫn runMigrations -> từng quên một bên, get() ném lỗi.
 *
 * Tham số ghi "MẪU" là giá trị tạm do website trường chưa công bố – cần Trung tâm Tuyển sinh xác nhận.
 */
/**
 * group: nhóm hiển thị trên trang quản trị (AI, RAG, SECURITY có tab riêng); label: tên ngắn cho cán bộ.
 * group/label chỉ dùng để hiển thị nên không lưu vào CSDL.
 */
let currentGroup = 'GENERAL';
const C = (key, value, type, label, description, extra = {}) => ({
  key, value: String(value), type, label, description, min: null, max: null, isPublic: false, group: currentGroup, ...extra,
});
const group = (name) => { currentGroup = name; return []; };

const CONFIG_DEFAULTS = [
  // --- AI tạo sinh ---
  ...group('AI'),
  C('AI_ENABLED', true, 'BOOL', 'Bật AI tạo sinh', 'Tắt thì trợ lý chỉ trả lời bằng câu hỏi thường gặp và trích nguyên văn tài liệu'),
  C('LLM_MODEL', 'gemini-2.5-flash', 'STRING', 'Mô hình trả lời', 'Tên mô hình Gemini dùng để soạn câu trả lời'),
  C('LLM_FALLBACK_MODEL', 'gemini-2.5-flash-lite', 'STRING', 'Mô hình dự phòng', 'Dùng khi mô hình chính lỗi hoặc quá tải. Để trống nếu không dùng'),
  // Phân việc: mỗi việc chọn nhà cung cấp chính; lỗi/hết ngân sách tự chuyển sang bên còn lại.
  C('AI_PROVIDER_CHAT', 'BALANCE', 'STRING', 'Trả lời chat của thí sinh', 'Chia đều: mỗi câu đi bên (Groq, Gemini, Mindtek) đang dùng ít token hôm nay nhất để giảm tải cho nhau. Lỗi/hết hạn mức tự chuyển lần lượt sang bên còn lại'),
  C('AI_PROVIDER_RECOMMEND', 'BALANCE', 'STRING', 'Giải thích "Gợi ý ngành"', 'Câu giải thích ngắn sau bài trắc nghiệm gợi ý ngành (Groq dùng mô hình nhỏ)'),
  C('AI_PROVIDER_ANALYTICS', 'GEMINI', 'STRING', 'AI phân tích trang Tổng quan', 'Nhận định số liệu cho lãnh đạo, chạy khi cán bộ bấm nút'),
  C('GROQ_MODEL', 'openai/gpt-oss-120b', 'STRING', 'Mô hình Groq', 'Tên mô hình trên console.groq.com/docs/models. Groq ngừng mô hình thì đổi ở đây'),
  C('GROQ_FALLBACK_MODEL', 'openai/gpt-oss-20b', 'STRING', 'Mô hình Groq dự phòng', 'Dùng khi mô hình Groq chính lỗi. Để trống nếu không dùng'),
  C('GROQ_SMALL_MODEL', 'openai/gpt-oss-20b', 'STRING', 'Mô hình Groq cho việc nhỏ', 'Dùng cho câu giải thích "Gợi ý ngành" – nhanh, rẻ'),
  C('GROQ_DAILY_TOKEN_BUDGET', 0, 'INT', 'Ngân sách token Groq/ngày', 'Vượt mức thì việc của Groq chuyển sang Gemini. 0 = không giới hạn riêng (vẫn tính trong ngân sách chung)', { min: 0, max: 100000000 }),
  C('GEMINI_DAILY_TOKEN_BUDGET', 0, 'INT', 'Ngân sách token Gemini/ngày', 'Vượt mức thì việc chat/phân tích chuyển sang Groq; tra Google, vector, đọc scan tạm dừng. 0 = không giới hạn riêng', { min: 0, max: 100000000 }),
  // Mindtek (bot.mindtek.ai): nhà cung cấp thứ 3, gọi ngầm từ máy chủ – thí sinh vẫn dùng khung chat của HHT.
  C('MINDTEK_ENABLED', false, 'BOOL', 'Dùng Mindtek', 'Mặc định TẮT: Mindtek là endpoint không chính thức của bên thứ ba (câu hỏi của thí sinh được gửi sang máy chủ của họ). Chỉ bật khi Nhà trường đã đồng ý'),
  C('MINDTEK_BOT_ID', '1b94a3a9-eae9-4566-a648-ca2265f7e484', 'STRING', 'Bot ID Mindtek', 'Mã bot lấy ở Mindtek → Web Deployment → Embed (đoạn cuối đường dẫn /embed/…). Để trống = không dùng Mindtek'),
  C('MINDTEK_BASE_URL', 'https://chatbot-platform-kappa.vercel.app', 'STRING', 'Địa chỉ máy chủ Mindtek', 'Phần đầu đường dẫn trong mã nhúng (trước /embed/). Chỉ đổi khi Mindtek đổi tên miền'),
  C('MINDTEK_TIMEOUT_SECONDS', 30, 'INT', 'Thời gian chờ Mindtek (giây)', 'Mindtek trả lời chậm hơn Groq; quá thời gian này tự chuyển sang Groq/Gemini', { min: 5, max: 90 }),
  C('MINDTEK_DAILY_TOKEN_BUDGET', 0, 'INT', 'Ngân sách token Mindtek/ngày', 'Token Mindtek là ước lượng (~4 ký tự/token). Vượt mức thì chuyển sang Groq/Gemini. 0 = không giới hạn riêng', { min: 0, max: 100000000 }),
  // Giá tham khảo (USD / 1 triệu token) để ước tính chi phí nếu dùng gói trả phí. Cập nhật theo trang giá của nhà cung cấp.
  C('PRICE_GROQ_IN', 0.15, 'NUMBER', 'Giá Groq – token vào (USD/1 triệu)', 'Giá tham khảo openai/gpt-oss-120b (groq.com/pricing)', { min: 0, max: 1000 }),
  C('PRICE_GROQ_OUT', 0.6, 'NUMBER', 'Giá Groq – token ra (USD/1 triệu)', 'Giá tham khảo openai/gpt-oss-120b', { min: 0, max: 1000 }),
  C('PRICE_GEMINI_IN', 0.3, 'NUMBER', 'Giá Gemini – token vào (USD/1 triệu)', 'Giá tham khảo gemini-2.5-flash gói trả phí (ai.google.dev/pricing)', { min: 0, max: 1000 }),
  C('PRICE_GEMINI_OUT', 2.5, 'NUMBER', 'Giá Gemini – token ra (USD/1 triệu)', 'Giá tham khảo gemini-2.5-flash gói trả phí', { min: 0, max: 1000 }),
  C('PRICE_GEMINI_SEARCH_PER_1000', 35, 'NUMBER', 'Giá tra Google (USD/1.000 lượt)', 'Gemini 2.5: 1.500 lượt/ngày miễn phí, vượt thì tính theo giá này', { min: 0, max: 1000 }),
  C('USD_VND_RATE', 26000, 'INT', 'Tỷ giá USD → VNĐ', 'Dùng để quy đổi chi phí ước tính', { min: 1000, max: 100000 }),
  C('LLM_TEMPERATURE', 0.2, 'NUMBER', 'Độ sáng tạo', 'Thấp = câu trả lời ổn định, bám tài liệu; cao = diễn đạt phong phú hơn', { min: 0, max: 1 }),
  C('LLM_TIMEOUT_SECONDS', 20, 'INT', 'Thời gian chờ tối đa (giây)', 'Quá thời gian này trợ lý chuyển sang trích nguyên văn tài liệu', { min: 5, max: 60 }),
  C('MAX_ANSWER_TOKENS', 800, 'INT', 'Độ dài tối đa (token)', 'Trần token cho mỗi câu trả lời', { min: 100, max: 4000 }),
  C('MAX_HISTORY_TURNS', 6, 'INT', 'Số lượt hội thoại nhớ', 'Số lượt hỏi – đáp gần nhất gửi kèm để AI hiểu ngữ cảnh', { min: 0, max: 20 }),
  C('DAILY_TOKEN_BUDGET', 400000, 'INT', 'Ngân sách token mỗi ngày', 'Vượt mức này trợ lý chỉ trả lời bằng FAQ và trích văn bản đến hết ngày. 0 = không dùng AI', { min: 0, max: 100000000 }),
  C('AI_ASSISTANT_NAME', 'Tư vấn tuyển sinh', 'STRING', 'Tên trợ lý', 'Hiện ở đầu khung chat và trong lời nhắc gửi AI', { isPublic: true }),
  C('AI_TONE', 'THAN_THIEN', 'STRING', 'Giọng văn', 'Cách xưng hô và mức độ trang trọng của câu trả lời'),
  C('AI_ANSWER_MAX_WORDS', 150, 'INT', 'Số từ tối đa mỗi câu trả lời', 'Hướng dẫn độ dài cho AI', { min: 50, max: 400 }),
  C('AI_EXTRA_INSTRUCTIONS', '', 'STRING', 'Hướng dẫn bổ sung', 'Yêu cầu riêng của Nhà trường gửi kèm cho AI (không thay được các quy tắc chống bịa)'),
  C('AI_WEB_SEARCH_ENABLED', true, 'BOOL', 'Tra cứu Internet khi thiếu tài liệu', 'Kho tri thức không đủ căn cứ thì AI tra Google trên các tên miền được phép (mục bên dưới) và trả lời kèm nguồn web, có ghi chú "chưa phải văn bản chính thức". Số liệu không có nguồn được phép bị bỏ. Tắt thì báo hotline như cũ'),
  C('AI_OFFICIAL_SITE', 'hht.edu.vn', 'STRING', 'Website chính thức để tra Google', 'AI tìm trên website này (site:…). Nguồn nào được dùng để trả lời do mục "Tên miền được dùng làm nguồn" quyết định. Chỉ ghi tên miền, vd: hht.edu.vn'),
  C('AI_WEB_ALLOWED_DOMAINS', 'hht.edu.vn', 'STRING', 'Tên miền được dùng làm nguồn khi tra Internet', 'Câu hỏi tuyển sinh tra trên Internet chỉ được trả lời khi có nguồn thuộc các tên miền này (phân tách bằng dấu phẩy, vd: hht.edu.vn, moet.gov.vn). Nguồn khác bị bỏ; không còn nguồn nào thì báo hotline'),
  C('AI_WEB_GENERAL_ENABLED', false, 'BOOL', 'Trả lời câu hỏi ngoài tuyển sinh bằng Google', 'Mặc định TẮT: trợ lý của Trường chỉ hỗ trợ tuyển sinh. Bật: câu hỏi chung (kiến thức, đời sống…) được AI tra Google và trả lời kèm nguồn – tốn token và Trường chịu trách nhiệm nội dung'),
  C('AI_OCR_ENABLED', true, 'BOOL', 'AI đọc tài liệu scan/ảnh', 'PDF scan, ảnh chụp thông báo (JPG, PNG) được AI đọc thành chữ khi nạp vào kho tri thức (tốn token). Tắt thì tài liệu scan báo lỗi như cũ'),
  C('AI_RECOMMEND_EXPLAIN', true, 'BOOL', 'AI giải thích kết quả gợi ý ngành', 'Tắt thì trang Gợi ý ngành chỉ hiện lý do tính theo điểm'),
  C('EMBEDDING_MODEL', 'gemini-embedding-001', 'STRING', 'Mô hình vector', 'Đổi mô hình thì hệ thống tự tạo lại vector cho toàn bộ kho'),
  C('EMBEDDING_DIM', 768, 'INT', 'Số chiều vector', 'Đổi thì hệ thống tự tạo lại vector cho toàn bộ kho', { min: 128, max: 3072 }),
  // --- Tìm kiếm tài liệu & FAQ ---
  ...group('RAG'),
  C('RAG_ALL_YEARS', false, 'BOOL', 'Dùng tài liệu của mọi năm học', 'Bật: trợ lý học toàn bộ tài liệu đã công bố (mọi năm học, ghi rõ năm và ưu tiên văn bản mới nhất). Tắt: chỉ dùng tài liệu năm tuyển sinh hiện hành trở đi'),
  C('RAG_TOP_K', 5, 'INT', 'Số đoạn tài liệu đưa cho AI', 'Số đoạn văn bản liên quan nhất gửi kèm câu hỏi', { min: 1, max: 10 }),
  C('RAG_MIN_SCORE', 0.6, 'NUMBER', 'Ngưỡng giống nghĩa', 'Độ giống tối thiểu (khi đã có vector) để coi là có căn cứ trả lời', { min: 0, max: 1 }),
  C('RAG_MIN_LEXICAL_SCORE', 0.5, 'NUMBER', 'Ngưỡng trùng từ khóa', 'Tỉ lệ từ khóa trùng tối thiểu để coi là có căn cứ trả lời', { min: 0, max: 1 }),
  C('FAQ_MATCH_SCORE', 0.85, 'NUMBER', 'Ngưỡng khớp FAQ (vector)', 'Đạt ngưỡng này thì trả nguyên văn câu trả lời FAQ đã duyệt', { min: 0, max: 1 }),
  C('FAQ_LEXICAL_MATCH_SCORE', 0.62, 'NUMBER', 'Ngưỡng khớp FAQ (từ khóa)', 'Dùng khi chưa có vector', { min: 0, max: 1 }),
  C('KB_AUTO_PUBLISH', false, 'BOOL', 'Tự công bố tài liệu sau khi xử lý', 'Mặc định TẮT: tài liệu xử lý xong nằm ở trạng thái Sẵn sàng, người có quyền bấm Công bố thì trợ lý mới dùng. Bật thì tài liệu tải lên được dùng ngay, không qua duyệt'),
  C('AI_CACHE_ENABLED', true, 'BOOL', 'Dùng bộ nhớ đệm', 'Câu hỏi lặp lại lấy câu trả lời đã có, không tốn token'),
  C('CACHE_TTL_HOURS', 72, 'INT', 'Giữ bộ nhớ đệm (giờ)', 'Câu trả lời đệm tự hết hạn sau số giờ này', { min: 1, max: 720 }),
  // --- Đăng nhập & mật khẩu ---
  ...group('SECURITY'),
  C('PASSWORD_MIN_LENGTH', 10, 'INT', 'Độ dài mật khẩu tối thiểu', 'Áp dụng khi đặt hoặc đổi mật khẩu (luôn cần cả chữ và số)', { min: 8, max: 64 }),
  C('SESSION_TTL_HOURS', 8, 'INT', 'Thời hạn phiên đăng nhập (giờ)', 'Hết thời hạn cán bộ phải đăng nhập lại', { min: 1, max: 72 }),
  C('LOGIN_MAX_FAILED_ATTEMPTS', 5, 'INT', 'Số lần nhập sai trước khi khóa', 'Nhập sai mật khẩu liên tiếp bấy nhiêu lần thì tạm khóa tài khoản', { min: 3, max: 20 }),
  C('LOGIN_LOCK_MINUTES', 15, 'INT', 'Thời gian tạm khóa (phút)', 'Tài khoản tự mở lại sau số phút này', { min: 1, max: 1440 }),
  C('SESSION_BIND_BROWSER', true, 'BOOL', 'Khóa phiên theo trình duyệt', 'Phiên đăng nhập chỉ dùng được trên đúng loại trình duyệt + hệ điều hành đã đăng nhập; mã phiên bị lấy cắp dùng ở máy khác sẽ bị hủy ngay và báo Telegram'),
  C('SESSION_IDLE_MINUTES', 120, 'INT', 'Tự đăng xuất khi không thao tác (phút)', 'Bỏ máy quá số phút này thì phiên hết hiệu lực, phải đăng nhập lại (chống người khác dùng máy đang mở)', { min: 10, max: 1440 }),
  C('TWO_FACTOR_REQUIRED', 'SUPER_ADMIN', 'STRING', 'Bắt buộc xác nhận qua Telegram', 'Tài khoản thuộc nhóm này phải liên kết Telegram; đăng nhập trên máy lạ cần mã/nút xác nhận gửi vào Telegram'),
  C('NOTIFY_CHANGES_ENABLED', true, 'BOOL', 'Thông báo qua Telegram', 'Cảnh báo bảo mật (đăng nhập sai, IP mới, đổi tài khoản/quyền/cấu hình, xuất dữ liệu) gửi NGAY; các thay đổi khác gom vào báo cáo định kỳ'),
  C('NOTIFY_DIGEST_MINUTES', 30, 'INT', 'Báo cáo định kỳ (phút)', 'Cứ bấy nhiêu phút gửi 1 bản tóm tắt: tình trạng hệ thống, số câu hỏi, lịch hẹn, AI và các thay đổi thường. Lỗi/sự cố luôn gửi ngay', { min: 10, max: 1440 }),
  C('NOTIFY_LOGINS', 'ALL', 'STRING', 'Báo đăng nhập', 'Liệt kê đăng nhập thành công trong báo cáo định kỳ (đăng nhập sai, bị khóa, IP mới luôn báo ngay)'),
  C('NOTIFY_HANDOFFS', true, 'BOOL', 'Báo câu hỏi chờ cán bộ', 'Thí sinh gửi câu hỏi cần cán bộ trả lời -> báo NGAY vào Telegram (không kèm SĐT/email); câu quá 24 giờ được nhắc trong báo cáo định kỳ'),
  C('NOTIFY_CONTENT_CHANGES', true, 'BOOL', 'Báo thay đổi nội dung', 'Liệt kê thay đổi ngành, học phí, Hỏi đáp, thẻ liên hệ, lịch nhận hồ sơ trong báo cáo định kỳ'),
  // --- Chung ---
  ...group('GENERAL'),
  C('CURRENT_ADMISSION_YEAR', 2026, 'INT', 'Năm tuyển sinh', 'Năm tuyển sinh hiện hành (2026 = năm học 2026–2027)', { min: 2020, max: 2100 }),
  // --- Liên hệ & giao diện (công khai) ---
  ...group('CONTACT'),
  C('SCHOOL_NAME', 'Trường Cao đẳng Công nghệ cao Hà Nội', 'STRING', 'Tên trường', 'Tên trường hiển thị', { isPublic: true }),
  C('HOTLINE', '0981 670 588', 'STRING', 'Hotline', 'Hotline tuyển sinh chung (chân trang website trường)', { isPublic: true }),
  C('ADMISSION_EMAIL', 'tuyensinh@hht.edu.vn', 'STRING', 'Email tuyển sinh', 'Email tuyển sinh', { isPublic: true }),
  C('FACULTY_PAGES', '{"Chăm sóc sắc đẹp": "https://hht.edu.vn/khoa-hoc/khoa-cham-soc-sac-dep/", "Công nghệ Cơ khí": "https://hht.edu.vn/khoa-hoc/khoa-co-khi/", "Công nghệ thông tin": "https://hht.edu.vn/khoa-hoc/khoa-cong-nghe-thong-tin/", "Công nghệ ô tô": "https://hht.edu.vn/khoa-hoc/khoa-cong-nghe-o-to/", "Kinh tế – Du lịch": "https://hht.edu.vn/khoa-hoc/khoa-ngoai-ngu-kinh-te/", "Kỹ thuật Điện – Điện tử": "https://hht.edu.vn/khoa-hoc/khoa-dien-dien-tu/", "Ngoại ngữ – Đào tạo quốc tế": "https://hht.edu.vn/khoa-hoc/khoa-ngoai-ngu-dao-tao-quoc-te/", "Nông nghiệp – Tài nguyên – Môi trường": "https://hht.edu.vn/khoa-hoc/khoa-nn-tn-mt-2/", "Khoa học cơ bản": "https://hht.edu.vn/khoa-hoc/khoa-khoa-hoc-co-ban/"}', 'JSON', 'Trang giới thiệu các khoa', 'Bấm tên khoa trên trang Ngành học sẽ mở trang giới thiệu khoa trên hht.edu.vn. Dạng {"Tên khoa": "https://…"}; tên khoa ghi đúng như cột Khoa của ngành', { isPublic: true }),
  C('OFFICIAL_REGISTER_URL', 'https://hht.edu.vn/dang-ky-ho-so-tuyen-sinh-truc-tuyen/', 'STRING', 'Trang đăng ký chính thức', 'Trang đăng ký xét tuyển trực tuyến chính thức', { isPublic: true }),
  C('FANPAGE_URL', 'https://facebook.com/tuyensinh.hht.edu.vn', 'STRING', 'Trang Facebook tuyển sinh', 'Đường dẫn trang Facebook tuyển sinh (chân trang)', { isPublic: true }),
  C('OFFICE_HOURS_TEXT', 'Thứ Hai – Thứ Bảy: 7h30 – 11h30 và 13h30 – 17h00', 'STRING', 'Giờ làm việc', 'Giờ tiếp nhận hồ sơ, tư vấn trực tiếp (hiện trên trang Liên hệ)', { isPublic: true }),
  C('CONTACT_PAGE_TITLE', 'Liên hệ tuyển sinh', 'STRING', 'Tiêu đề trang Liên hệ', 'Dòng tiêu đề lớn đầu trang Liên hệ (để trống: dùng "Liên hệ tuyển sinh")', { isPublic: true }),
  C('CONTACT_PAGE_INTRO', 'Gọi, nhắn tin hoặc đến trực tiếp Trung tâm Tuyển sinh & Giải quyết việc làm – cán bộ tư vấn luôn sẵn sàng hỗ trợ bạn.', 'STRING', 'Lời giới thiệu trang Liên hệ', 'Đoạn giới thiệu dưới tiêu đề trang Liên hệ', { isPublic: true }),
  C('ZALO_OA_URL', '', 'STRING', 'Zalo OA tuyển sinh', 'Đường dẫn Zalo Official Account (nếu có), hiện trên trang Liên hệ', { isPublic: true }),
  C('SUBMISSION_ADDRESS', 'Trung tâm Tuyển sinh & Giải quyết việc làm – Tầng 1 nhà A, Cơ sở 1, Phố Nhuệ Giang, Phường Xuân Phương, TP. Hà Nội', 'STRING', 'Địa chỉ nộp hồ sơ', 'Địa chỉ nộp hồ sơ (hiện trên lịch hẹn)', { isPublic: true }),
  C('CHAT_GREETING', 'Chào bạn! Đây là kênh tư vấn tuyển sinh của Trường Cao đẳng Công nghệ cao Hà Nội. Bạn cần tìm hiểu về ngành học, học phí, hồ sơ hay lịch xét tuyển?', 'STRING', 'Lời chào trợ lý', 'Lời chào đầu cuộc trò chuyện', { isPublic: true }),
  C('CONSULT_ENABLED', true, 'BOOL', 'Cho đăng ký tư vấn với cán bộ', 'Trang Liên hệ hiện nút "Liên hệ với cán bộ": thí sinh chọn hệ, chọn cô/thầy và để lại họ tên + SĐT', { isPublic: true }),
  C('CONSULT_AUTO_BALANCE', true, 'BOOL', 'Tự san sẻ khi cán bộ quá tải', 'Cán bộ được chọn đã đủ số người tư vấn thì yêu cầu tự chuyển cho cán bộ cùng hệ đang ít việc nhất (nếu cán bộ đó cho phép san sẻ)'),
  C('HANDOFF_ENABLED', true, 'BOOL', 'Cho gửi câu hỏi cho cán bộ', 'Cho phép thí sinh gửi câu hỏi cho cán bộ', { isPublic: true }),
  C('MESSENGER_ENABLED', false, 'BOOL', 'Kênh Messenger', 'Bật kênh Fanpage Messenger'),
  C('DATA_RETENTION_DAYS', 365, 'INT', 'Lưu dữ liệu chat (ngày)', 'Sau số ngày này nội dung chat được ẩn danh/xóa', { min: 30, max: 3650 }),
  C('ALLOWED_EMBED_ORIGINS', '["https://hht.edu.vn","https://www.hht.edu.vn"]', 'JSON', 'Website được nhúng khung chat', 'Website được nhúng widget chat (iframe)'),
  // --- Gợi ý ngành ---
  ...group('RECOMMEND'),
  C('RECOMMEND_WEIGHTS', '{"riasec":0.6,"subject":0.25,"preference":0.15}', 'JSON', 'Trọng số gợi ý ngành', 'Trọng số chấm điểm gợi ý ngành (tổng = 1)'),
  C('RECOMMEND_SURVEY_WEIGHTS', '{"interest":0.4,"subject":0.2,"work":0.2,"priority":0.2,"tier2":0.3}', 'JSON', 'Trọng số khảo sát gợi ý ngành', 'Tầng 1: lĩnh vực quan tâm (interest), môn thế mạnh (subject), kiểu công việc (work), yếu tố quan trọng (priority). tier2 = tỉ trọng các câu tầng 2 khi chốt ngành (0–1)'),
  C('POPULAR_QUESTIONS_MODE', 'AUTO', 'STRING', 'Câu hỏi nhanh trang chủ', 'AUTO = câu thí sinh hỏi nhiều nhất (bù bằng câu nhập tay khi chưa đủ); MIXED = câu nhập tay đứng trước rồi tới câu hỏi nhiều; MANUAL = chỉ câu nhập tay'),
  C('POPULAR_QUESTIONS_COUNT', 5, 'INT', 'Số câu hỏi nhanh', 'Số nút câu hỏi nhanh dưới ô hỏi ở trang chủ', { min: 1, max: 10 }),
  C('POPULAR_QUESTIONS_DAYS', 60, 'INT', 'Tính câu hỏi nhiều trong (ngày)', 'Chỉ đếm câu hỏi trong số ngày gần nhất này – câu hỏi theo mùa tuyển sinh tự thay đổi', { min: 1, max: 365 }),
  C('POPULAR_QUESTIONS_MIN_SESSIONS', 3, 'INT', 'Câu tự gõ: tối thiểu số người hỏi', 'Câu thí sinh tự gõ chỉ được hiện khi ít nhất từng ấy phiên khác nhau hỏi (câu trả lời khớp Hỏi đáp đã duyệt thì không cần)', { min: 1, max: 100 }),
  C('POPULAR_QUESTIONS_HIDDEN', '[]', 'JSON', 'Câu hỏi nhanh bị ẩn', 'Danh sách câu Phòng Tuyển sinh không muốn hiện ở trang chủ (sửa ở Nội dung trang web › Trang chủ)'),
  C('ROADMAP_LAYOUT', '{}', 'JSON', 'Bố cục sơ đồ lộ trình', 'Khoảng cách tầng/ngang, độ rộng ô và vị trí từng ô sau khi kéo thả (sửa ở Quản trị › Lộ trình học tập)'),
  C('RECOMMEND_TOP_N', 3, 'INT', 'Số ngành gợi ý', 'Số ngành gợi ý', { min: 1, max: 10 }),
  C('RECOMMEND_PRIORITY_BOOST', 0.08, 'NUMBER', 'Mức ưu tiên ngành chỉ tiêu cao', 'Cộng thêm điểm (0–0,3) cho ngành được đánh dấu "Ưu tiên gợi ý" và ngành có tổng chỉ tiêu cao / còn nhiều suất; 0 = không ưu tiên', { min: 0, max: 0.3 }),
  // --- Đặt lịch nộp hồ sơ (M6) – MẪU, chờ trường xác nhận ---
  ...group('APPOINTMENT'),
  C('APPOINTMENT_ENABLED', true, 'BOOL', 'Bật đặt lịch', 'Bật đặt lịch hẹn nộp hồ sơ', { isPublic: true }),
  C('OFFICE_TIME_SLOTS', '08:00-11:30,13:30-16:30', 'STRING', 'Khung giờ tiếp nhận', 'MẪU – Khung giờ tiếp nhận (trường chưa công bố giờ làm việc)'),
  C('OFFICE_WORKING_DAYS', '1,2,3,4,5,6', 'LIST', 'Ngày tiếp nhận', 'MẪU – Ngày tiếp nhận: 1=Thứ Hai … 7=Chủ nhật', { min: 1, max: 7 }),
  C('APPOINTMENT_SLOT_MINUTES', 30, 'INT', 'Độ dài khung hẹn (phút)', 'Độ dài mỗi khung hẹn (phút)', { min: 15, max: 120 }),
  C('APPOINTMENT_CAPACITY_PER_SLOT', 10, 'INT', 'Số lịch mỗi khung', 'Số lịch tối đa mỗi khung', { min: 1, max: 100 }),
  C('APPOINTMENT_DAYS_AHEAD', 14, 'INT', 'Mở lịch trước (ngày)', 'Mở lịch trước bao nhiêu ngày', { min: 1, max: 60 }),
  C('APPOINTMENT_MIN_LEAD_HOURS', 2, 'INT', 'Đặt trước tối thiểu (giờ)', 'Đặt trước tối thiểu (giờ)', { min: 0, max: 72 }),
  C('APPOINTMENT_MAX_ACTIVE_PER_VISITOR', 1, 'INT', 'Số lịch mỗi người', 'Số lịch đang hiệu lực tối đa mỗi người', { min: 1, max: 5 }),
  C('APPOINTMENT_MAX_RESCHEDULE', 2, 'INT', 'Số lần đổi lịch', 'Số lần đổi lịch tối đa', { min: 0, max: 10 }),
  C('APPOINTMENT_REQUIRE_COMPLETE', true, 'BOOL', 'Bắt buộc đủ giấy tờ', 'Thí sinh phải đánh dấu đủ giấy tờ bắt buộc (danh mục ở tab Thông tin tuyển sinh › Hồ sơ) mới được chọn ngày giờ và đặt lịch', { isPublic: true }),
  C('APPOINTMENT_REQUIRE_CONTACT', true, 'BOOL', 'Bắt buộc họ tên và SĐT', 'Thí sinh phải nhập họ tên và số điện thoại (xác thực OTP) khi đặt lịch; email và địa chỉ thường trú không bắt buộc', { isPublic: true }),
  C('APPOINTMENT_REQUIRE_EMAIL', false, 'BOOL', 'Bắt buộc email khi đặt lịch', 'Mặc định TẮT: email không bắt buộc (chỉ cần họ tên + SĐT đã xác thực OTP). Bật nếu Nhà trường muốn bắt buộc email', { isPublic: true }),
  C('APPOINTMENT_DAILY_LIMIT', 0, 'INT', 'Giới hạn hồ sơ mỗi ngày', 'Số hồ sơ (lịch hẹn) tối đa nhận trong một ngày; 0 = chỉ giới hạn theo sức chứa từng khung giờ. Sửa riêng từng ngày ở tab Lịch hẹn', { min: 0, max: 100000, isPublic: true }),
  C('APPOINTMENT_WARN_REMAINING', 20, 'INT', 'Báo vàng khi còn (lịch)', 'Ngày còn ít hơn hoặc bằng số chỗ này thì trang đặt lịch và trang quản trị hiện cảnh báo màu vàng', { min: 0, max: 10000, isPublic: true }),
  C('QUOTA_WARN_THRESHOLD', 10, 'INT', 'Báo vàng chỉ tiêu ngành khi còn', 'Ngành có giới hạn chỉ tiêu: còn ít hơn hoặc bằng số suất này thì hiện cảnh báo vàng (từng ngành có thể đặt riêng)', { min: 0, max: 10000, isPublic: true }),
  C('OTP_REQUIRED', true, 'BOOL', 'Bắt buộc xác thực SĐT bằng OTP', 'Thí sinh phải nhập mã OTP gửi về số điện thoại trước khi xác nhận đặt lịch', { isPublic: true }),
  C('OTP_MODE', 'DEMO', 'STRING', 'Cách gửi OTP', 'DEMO = chạy thử, mã hiện ngay trên màn hình; SMS = cổng SMS bên dưới; ZALO = tin Zalo (mẫu ZNS của OA Trường); ZALO_SMS = Zalo trước, lỗi thì gửi SMS', { isPublic: true }),
  C('OTP_TTL_MINUTES', 5, 'INT', 'Hiệu lực mã OTP (phút)', 'Mã OTP hết hạn sau số phút này', { min: 1, max: 30 }),
  C('OTP_RESEND_SECONDS', 60, 'INT', 'Chờ gửi lại OTP (giây)', 'Khoảng cách tối thiểu giữa hai lần gửi mã cho cùng số điện thoại', { min: 15, max: 600 }),
  C('OTP_MAX_PER_HOUR', 5, 'INT', 'Số mã OTP tối đa mỗi giờ / SĐT', 'Chống gửi tin nhắn hàng loạt tốn tiền', { min: 1, max: 30 }),
  C('APPOINTMENT_REMIND_ENABLED', false, 'BOOL', 'Nhắc lịch hẹn hôm trước', 'Chiều hôm trước ngày hẹn gửi thí sinh tin nhắc (Zalo/SMS) – giảm vắng hẹn. Bật khi đã cấu hình Zalo hoặc cổng SMS'),
  C('APPOINTMENT_REMIND_HOUR', 17, 'INT', 'Giờ gửi tin nhắc', 'Từ giờ này (giờ VN) hôm trước ngày hẹn bắt đầu gửi tin nhắc', { min: 7, max: 21 }),
  C('APPOINTMENT_REMIND_CHANNEL', 'ZALO_SMS', 'STRING', 'Kênh nhắc lịch', 'ZALO = tin Zalo; SMS = tin nhắn; ZALO_SMS = Zalo trước, lỗi thì SMS'),
  C('ZALO_ZNS_REMIND_TEMPLATE_ID', '', 'STRING', 'Mã mẫu tin Zalo nhắc lịch', 'Mẫu tin "nhắc lịch hẹn" đã được Zalo duyệt (khác mẫu OTP)'),
  C('ZALO_ZNS_REMIND_DATA', '{"customer_name":"{name}","booking_code":"{code}","date":"{date}","time":"{time}"}', 'STRING', 'Tham số mẫu Zalo nhắc lịch (JSON)', 'Tên tham số trong mẫu -> giá trị. Dùng được {name} {code} {date} {time} {end} {address} {hotline}'),
  C('SMS_REMIND_TEMPLATE', 'HHT Tuyen sinh: nhac lich nop ho so {date} luc {time}, ma {code}. Dia chi: {address}. Doi/huy lich: tra cuu ma tren website.', 'STRING', 'Nội dung SMS nhắc lịch', 'Không dấu (SMS có dấu tốn gấp đôi). Dùng được {name} {code} {date} {time} {end} {address} {hotline}'),
  C('ZALO_APP_ID', '', 'STRING', 'Zalo: App ID của ứng dụng', 'Lấy ở developers.zalo.me › ứng dụng đã liên kết OA của Trường. App Secret nhập ở Cấu hình › Gửi mã qua Zalo (được mã hóa). Để trống = dùng biến môi trường ZALO_APP_ID'),
  C('ZALO_ZNS_TEMPLATE_ID', '', 'STRING', 'Mã mẫu tin Zalo (template_id)', 'Mã mẫu tin OTP đã được Zalo duyệt (xem docs/GUI-MA-QUA-ZALO.md). Sửa cùng App ID/App Secret ở Cấu hình › Gửi mã qua Zalo'),
  C('ZALO_ZNS_OTP_PARAM', 'otp', 'STRING', 'Tên tham số mã OTP trong mẫu Zalo', 'Đúng tên tham số khi đăng ký mẫu, vd mẫu "Mã xác thực của bạn là <otp>" thì nhập otp'),
  C('ZALO_ZNS_EXTRA_DATA', '', 'STRING', 'Tham số thêm cho mẫu Zalo (JSON)', 'Nếu mẫu có thêm tham số, vd {"minutes":"{minutes}","school":"HHT"}; {minutes} = số phút hiệu lực'),
  C('ZALO_ZNS_DEV_MODE', false, 'BOOL', 'Zalo: chế độ thử nghiệm', 'Bật khi mẫu đang thử: Zalo chỉ gửi tới SĐT quản trị OA/ứng dụng và không tính phí. Tắt khi vận hành thật'),
  C('SMS_GATEWAY_URL', '', 'STRING', 'Địa chỉ cổng SMS', 'URL gọi nhà cung cấp SMS (eSMS, SpeedSMS, Viettel…). Dùng {phone} {message} {apiKey} {secretKey}; khóa đặt trong .env (SMS_API_KEY, SMS_SECRET_KEY, SMS_GATEWAY_AUTH)'),
  C('SMS_GATEWAY_METHOD', 'GET', 'STRING', 'Phương thức gọi cổng SMS', 'GET hoặc POST'),
  C('SMS_GATEWAY_BODY', '', 'STRING', 'Nội dung gửi cổng SMS (POST)', 'Mẫu JSON khi dùng POST, vd {"to":"{phone}","content":"{message}"}; để trống nếu dùng GET'),
  C('SMS_MESSAGE_TEMPLATE', 'Ma xac thuc dat lich nop ho so HHT: {code}. Hieu luc {minutes} phut. Khong chia se ma nay.', 'STRING', 'Mẫu tin nhắn OTP', 'Viết không dấu để tin không bị tách; {code} = mã, {minutes} = số phút hiệu lực'),
];

const CONFIG_META = Object.freeze(Object.fromEntries(CONFIG_DEFAULTS.map((d) => [d.key, { group: d.group, label: d.label }])));

module.exports = { CONFIG_DEFAULTS, CONFIG_META };
