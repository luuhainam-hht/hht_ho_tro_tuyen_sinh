# HHT Tuyển sinh AI

Hệ thống trợ lý ảo AI tư vấn tuyển sinh của **Trường Cao đẳng Công nghệ cao Hà Nội**. Đây là sản phẩm của giải pháp đổi mới sáng tạo cấp Trường năm học 2025–2026 do Khoa Công nghệ Thông tin thực hiện, với đề tài *"Ứng dụng trí tuệ nhân tạo nâng cao hiệu quả công tác tư vấn và tuyển sinh"*.

| Mô-đun | Trang / API | Nội dung |
|---|---|---|
| M1 Trợ lý ảo 24/7 | nút "Hỏi trợ lý" ở mọi trang, `chat.html`, `widget.js` | Trả lời lần lượt theo luật → FAQ đã duyệt → bộ nhớ đệm → truy xuất văn bản → LLM. Mọi câu trả lời đều dẫn nguồn. |
| M2 Kho tri thức | Admin › Kho tri thức | Tải văn bản PDF/DOCX/TXT, hệ thống chia đoạn và tạo vector. Người có quyền bấm công bố thì trợ lý mới dùng (`KB_AUTO_PUBLISH` mặc định tắt); có phiên bản theo năm. |
| M3 Cẩm nang số | `nganh.html`, `ho-so.html`, `lich-tuyen-sinh.html`, `huong-dan-dang-ky.html`, `cam-nang.html`, `lien-he.html` | Tra cứu ngành, checklist hồ sơ có thể in, lịch xét tuyển, các bước đăng ký. |
| M4 Gợi ý ngành | `goi-y-nganh.html` | Trắc nghiệm Holland RIASEC 18 câu, tự đánh giá môn học và mong muốn. Trả về top 3 ngành kèm điểm từng phần và lý do. |
| M5 Thống kê | Admin › Tổng quan | Câu hỏi theo ngày/giờ, tỉ lệ từng nguồn trả lời, top chủ đề/ngành, câu chưa trả lời được (gom cụm), độ trễ, token, xuất Excel. |
| M6 Đặt lịch nộp hồ sơ | `dat-lich.html`, `hen.html`, Admin › Lịch hẹn | Thí sinh nhận mã hẹn (không phải số thứ tự), đổi/hủy lịch, tải tệp .ics. Cán bộ check-in và xác nhận đã nhận hồ sơ. |
| M6+ Tra cứu & QR | `hen.html`, Admin › Lịch hẹn | Phiếu hẹn có mã QR (tải ảnh PNG, in kèm phiếu). Tra cứu bằng mã, quét QR bằng camera hoặc chọn ảnh; xem tiến trình hồ sơ và lịch sử thay đổi. Quên mã: nhập SĐT đã khai + ngày hẹn (`POST /api/appointments/recover`, giới hạn 6 lần/30 phút). Cán bộ bấm "Quét QR" để check-in. |
| Nhóm thực hiện | `thanh-vien.html` | Ảnh, họ tên, chức vụ, đơn vị, trách nhiệm của thành viên làm sản phẩm. Thêm người: chép một khối `<article class="member">`, đặt ảnh vào `public/img/team/`. |
| Chuyển cán bộ | Admin › Câu hỏi chờ cán bộ | Thí sinh đồng ý để lại liên hệ → cán bộ trả lời → có thể "Đưa vào FAQ" để Lãnh đạo duyệt. |

## Nâng cấp Phòng Tuyển sinh (12/2026)

| Chức năng | Ở đâu | Ghi chú |
|---|---|---|
| Trang Liên hệ mới | `lien-he.html` | Thẻ liên hệ nhanh, nơi nộp hồ sơ, cơ sở + "Chỉ đường", thẻ cán bộ (Gọi/Zalo), danh bạ có nút chép, giờ làm việc. Dữ liệu sửa ở Admin › Thông tin tuyển sinh › Liên hệ (nhóm được nhận dạng theo tên) và tham số `OFFICE_HOURS_TEXT`, `ZALO_OA_URL`. |
| Hệ tuyển sinh thêm/sửa/xóa | Admin › Thông tin tuyển sinh › Hệ tuyển sinh | Bảng `admission_levels`. Cột hệ ở trang Ngành học, bảng theo hệ, bộ lọc, trợ lý đều đọc danh mục này. Không xóa được hệ còn ngành tuyển (tạm ẩn thay thế). |
| Ngành: thêm / sửa / xóa | Admin › Ngành học | Xóa: còn lịch hẹn chưa xử lý thì hỏi xác nhận. Cán bộ Khoa chỉ xóa ngành của khoa mình. |
| Hỗ trợ học phí 2 cách | Admin › Ngành học › Sửa | "Theo học phí đã nhập ở trên" (% Nhà nước/Doanh nghiệp, tự tính số tiền từng hệ) hoặc "Cách tính khác" (ghi bằng lời). |
| Giới hạn chỉ tiêu ngành | Admin › Ngành học › Sửa | `majors.quota_limit`; còn ≤ ngưỡng thì báo vàng "còn N suất", đủ thì không chọn được ngành khi đặt lịch và không được gợi ý. |
| Giới hạn hồ sơ/ngày + báo vàng | Admin › Lịch hẹn › Cài đặt / Theo ngày | `APPOINTMENT_DAILY_LIMIT`, giới hạn riêng từng ngày (`appointment_day_limits`), `APPOINTMENT_WARN_REMAINING`. |
| Danh sách lịch hẹn, xuất Excel/CSV | Admin › Lịch hẹn › Danh sách | Lọc ngày, trạng thái, từ khóa; Excel gồm sheet "Lịch hẹn" và "Lịch sử thay đổi". |
| Đặt lịch: liên hệ bắt buộc + địa chỉ + OTP | `dat-lich.html` | Họ tên, SĐT, email bắt buộc (`APPOINTMENT_REQUIRE_CONTACT`); địa chỉ thường trú không bắt buộc; SĐT xác thực OTP (`OTP_REQUIRED`). `OTP_MODE=DEMO` hiện mã trên màn hình để chạy thử; vận hành thật đặt `OTP_MODE=SMS` + `SMS_GATEWAY_URL` và khóa trong `.env`. |
| Kinh phí nhập học | Admin › Kinh phí nhập học; trang chi tiết ngành, trang Hồ sơ | Học phí, khoản thu ("trong đó" không cộng tổng), thu hộ – chi hộ, học bổng đầu vào, miễn giảm theo diện kèm điều kiện. Trợ lý dùng ngay. |
| Câu hỏi gợi ý ngành, ưu tiên ngành | Admin › Gợi ý ngành | Thêm/sửa/ẩn/xóa câu hỏi RIASEC; bật "Ưu tiên gợi ý", mức cộng `RECOMMEND_PRIORITY_BOOST`. |
| Nhật ký thao tác | Admin › Nhật ký thao tác; Admin › Cấu hình & nhật ký | Thời gian "HH:mm dd/mm/yyyy", lọc ngày/người/thao tác, chi tiết từ → đến, xuất CSV. Phòng TS/Lãnh đạo thấy thao tác tuyển sinh; Khoa/Tư vấn thấy thao tác của mình; Quản trị thấy tất cả. |

## Chạy trên Windows (khuyên dùng)

Nhấp đúp **`hht-tuyen-sinh.bat`** để mở menu:

| Mục | Việc làm |
|---|---|
| 1. Cài đặt và tự sửa lỗi | Kiểm tra Node.js ≥ 20.10; cài thư viện (lỗi thì tự xóa `node_modules` rồi cài lại); tạo `.env` có hỏi từng mục; tự tạo CSDL nếu chưa có; tạo bảng và nạp dữ liệu |
| 2. Chạy hệ thống | Kiểm tra lỗi, đề nghị tắt chương trình đang chiếm cổng, mở trình duyệt |
| 3. Kiểm tra lỗi môi trường | Chỉ ra lỗi CSDL (chưa chạy, sai mật khẩu, thiếu CSDL, SSL), `.env`, cổng, thư mục tải lên – kèm cách sửa |
| 4. Chạy kiểm thử | Dùng CSDL riêng `<tên>_test` (tự tạo), không đụng dữ liệu thật |
| 5–6. Docker | Chỉ chạy PostgreSQL, hoặc chạy toàn bộ (db, app, HTTPS, sao lưu) |
| 7. Đặt lại mật khẩu admin | In mật khẩu tạm, bắt đổi khi đăng nhập |
| 8. Đẩy lên GitHub | Khởi tạo Git, gắn kho `luuhainam-hht/hht_ho_tro_tuyen_sinh`, kiểm tra cú pháp, commit, gộp thay đổi trên GitHub rồi push. Không bao giờ đẩy `.env` và `data/` |

Có thể gọi thẳng: `hht-tuyen-sinh.bat install | start | test | doctor | push | docker`.

Hai công cụ cơ sở dữ liệu (cần Docker Desktop, không cần cài PostgreSQL):

- **`dong-bo-neon-docker.bat`**: xem trạng thái hai bên; kéo dữ liệu Neon → Docker; đẩy Docker → Neon; sao lưu; khôi phục. Trước mỗi lần ghi đè đều sao lưu bên bị ghi vào `backups/`. Dữ liệu được nạp trong một transaction, lỗi giữa chừng thì bên đích giữ nguyên.
- **`cap-nhat-database-docker.bat`**: cập nhật bảng và nạp dữ liệu còn thiếu (giữ chỉnh sửa của cán bộ); ghi đè dữ liệu tuyển sinh bằng bản mới nhất của dự án; nhập lại file Excel dữ liệu rồi ghi đè; đặt lại mật khẩu quản trị trong Docker.

## Chạy nhanh (dòng lệnh)

```bash
npm ci
npm run setup              # tạo .env (hỏi CSDL, mật khẩu quản trị)
npm run doctor -- --fix     # kiểm tra & tự sửa (tạo CSDL nếu thiếu)
npm start                   # tự tạo bảng, nạp dữ liệu tuyển sinh, mở http://localhost:3000
```

- **Trang quản trị:** `http://localhost:3000/admin.html`. Đăng nhập lần đầu bằng `admin` / `ADMIN_INITIAL_PASSWORD`, hệ thống sẽ bắt đổi mật khẩu.
- **Chưa có khóa AI (`GEMINI_API_KEYS` / `GROQ_API_KEYS` hoặc thêm ở Admin › Cài đặt AI):** trợ lý vẫn trả lời đầy đủ bằng FAQ đã duyệt và trích nguyên văn văn bản, chỉ không dùng LLM.
- **Chạy thật (`NODE_ENV=production`):** bắt buộc đặt `VISITOR_HASH_SECRET` (không để giá trị mẫu), nếu không máy chủ dừng ngay khi khởi động. Đã có khóa API lưu trong CSDL thì giữ nguyên giá trị cũ.
- **Docker trên VPS:** `docker compose up -d --build` dựng 4 dịch vụ db (PostgreSQL), app, caddy (HTTPS tự động) và backup (pg_dump hằng ngày).
- **Render + Neon:** dùng `render.yaml`. **Biến môi trường tự cập nhật khi đẩy mã:** chạy `node scripts/sync-render-env.js --tao` để tạo `.env.render` từ mẫu `docs/render-env-mau.txt` (tệp chỉ nằm trên máy, không lên GitHub), điền `RENDER_API_KEY`, `RENDER_SERVICE_ID` và các biến cho web thật. Mỗi lần `hht-tuyen-sinh.bat push`, công cụ `scripts/sync-render-env.js` so sánh và thêm/sửa biến trên Render trước khi đẩy mã (không xóa biến nào; chặn `DATABASE_URL` trỏ máy cá nhân, `NODE_ENV` khác production, đổi chìa khóa mã hóa). Chỉ đổi biến mà không có mã mới thì tự yêu cầu Render triển khai lại. Xem trước: `npm run render:xem`; tạo tệp: `npm run render:tao`.
- **Nhúng vào website trường:** thêm `<script src="https://<tên-miền-hệ-thống>/widget.js" async></script>` vào trang, rồi thêm tên miền website vào tham số `ALLOWED_EMBED_ORIGINS` trong Admin.

## Dữ liệu

Dữ liệu tuyển sinh thật lấy từ file `docs/HHT_du_lieu_chatbot_tuyen_sinh.xlsx` do nhóm đề tài thu thập ngày 14/11/2026. File này được chuyển thành `db/seed/*.json` bằng lệnh `npm run import:excel -- <file.xlsx>`. Khi nạp, hệ thống áp dụng các quy tắc sau:

- **Câu hỏi – đáp:** 48 câu. Độ tin cậy A, B, D được duyệt sẵn. Độ tin cậy C (Q19, Q24) nạp ở trạng thái **chờ duyệt** vì các nguồn mâu thuẫn nhau.
- **Ngành:** 43 ngành. Mức hỗ trợ học phí của từng ngành luôn gắn nhãn "cần xác minh" và **không** đưa vào kho trả lời của trợ lý, vì bảng ngành 03/2026 và 08/2026 khác nhau.
- **Nguồn:** 22 nguồn. Nguồn đã cũ và nguồn ngoài (S21, S22) chỉ để đối chiếu, trợ lý không dùng để trả lời.
- **Dữ liệu tự gán:** hồ sơ RIASEC và mô tả ngành do nhóm đề tài gán để chạy thử gợi ý ngành (cột `profile_is_sample`), cần chuyên gia hướng nghiệp rà soát.
- **Giá trị MẪU:** giờ tiếp nhận và khung giờ hẹn (`OFFICE_TIME_SLOTS`) là giá trị mẫu vì website trường chưa công bố. Sửa trong Admin › Cấu hình.

Danh sách 16 điểm cần Nhà trường xác minh nằm ở `docs/DU-LIEU.md`.

## Cấu hình mặc định khi vận hành cho Trường

Từ bản 24/11/2026, các tham số sau mặc định **tắt** để nội dung trả lời luôn qua kiểm soát của Nhà trường. Admin vẫn bật lại được ở Admin › Cấu hình / Cài đặt AI. Khi cập nhật bản cũ, migration `2026-11-24-safe-defaults-for-production` chỉ tắt các tham số **chưa cán bộ nào sửa**; giá trị Admin đã tự chọn được giữ nguyên.

| Tham số | Mặc định | Ý nghĩa |
|---|---|---|
| `KB_AUTO_PUBLISH` | tắt | Tài liệu tải lên phải được bấm Công bố thì trợ lý mới dùng |
| `AI_WEB_GENERAL_ENABLED` | tắt | Trợ lý không trả lời câu hỏi ngoài tuyển sinh bằng Google |
| `MINDTEK_ENABLED` | tắt | Không gửi câu hỏi của thí sinh sang máy chủ Mindtek (bên thứ ba) |
| `RAG_ALL_YEARS` | tắt | Chỉ dùng tài liệu của năm tuyển sinh hiện hành trở đi |
| `AI_WEB_ALLOWED_DOMAINS` | `hht.edu.vn` | Tra Internet cho câu hỏi tuyển sinh chỉ nhận nguồn thuộc các tên miền này |

Các lớp kiểm soát bổ sung trong bản này:

- **Bộ nhớ đệm** tách theo ngành đang xem; câu hỏi nối tiếp trong cùng cuộc trò chuyện không đọc và không ghi bộ nhớ đệm.
- **Tra Internet**: nguồn ngoài tên miền cho phép bị loại; câu có số liệu (học phí, ngày, chỉ tiêu) chỉ được giữ khi Google xác nhận câu đó lấy từ nguồn được phép.
- **Giới hạn tần suất khung chat** theo từng cuộc trò chuyện (12 câu/phút), ngưỡng theo IP cao (200 câu/phút) để phòng máy hay buổi tư vấn dùng chung mạng không bị chặn.
- **Lọc câu hỏi dò bí mật** không còn chặn nhầm câu hỏi về ngành học (an ninh mạng, cơ sở dữ liệu, lập trình); câu nhắm vào hệ thống của Trường vẫn bị chặn.

## Trang quản trị: cài đặt AI và tài khoản

Chỉ tài khoản **Quản trị hệ thống** thấy hai mục này.

**Cài đặt AI** (`/admin.html` › Cài đặt AI):

- Bật/tắt AI tạo sinh. Khi tắt, trợ lý vẫn trả lời bằng câu hỏi thường gặp và trích nguyên văn tài liệu.
- Khóa API Gemini: thêm, kiểm tra, tạm tắt, đổi tên, xóa ngay trên giao diện, không cần sửa `.env` hay khởi động lại. Khóa được mã hóa AES-256-GCM trước khi lưu; giao diện chỉ hiện 4 ký tự đầu và cuối. Khóa trong `.env` vẫn dùng song song.
- Mô hình trả lời, mô hình dự phòng (tự chuyển khi mô hình chính lỗi), độ sáng tạo, thời gian chờ, độ dài tối đa, số lượt hội thoại nhớ, ngân sách token mỗi ngày.
- Cách trả lời: tên trợ lý (hiện trên khung chat), giọng văn, số từ tối đa, lời chào, hướng dẫn bổ sung của Nhà trường. Quy tắc chống bịa số liệu luôn đứng trước hướng dẫn bổ sung; nút "Xem lời nhắc gửi AI" hiện đúng nội dung gửi đi.
- Ngưỡng tìm tài liệu và khớp câu hỏi thường gặp, bật/tắt và thời gian giữ bộ nhớ đệm, nút xóa bộ nhớ đệm.
- Thử trợ lý: hỏi một câu, xem câu trả lời và từng bước xử lý (điểm khớp FAQ, đoạn tài liệu tìm được, mô hình đã dùng, lý do không dùng AI). Không ghi vào lịch sử hội thoại.
- Biểu đồ token 14 ngày, tỉ lệ câu trả lời do AI soạn.

**Tài khoản cán bộ**:

- Tạo tài khoản với mật khẩu tạm ngẫu nhiên hoặc mật khẩu tự đặt.
- Với từng tài khoản: đặt mật khẩu mới (có nút tạo ngẫu nhiên, tùy chọn bắt đổi ở lần đăng nhập sau), cấp mật khẩu tạm, gỡ tạm khóa do nhập sai, đăng xuất khỏi mọi thiết bị, khóa/mở tài khoản. Mọi thao tác ghi nhật ký.
- Chính sách: độ dài mật khẩu tối thiểu, thời hạn phiên đăng nhập, số lần nhập sai trước khi khóa, thời gian tạm khóa.
- Mọi cán bộ tự đổi mật khẩu bằng nút "Đổi mật khẩu" ở góc trên.

## Nâng cấp hiệu năng, giám sát, đánh giá AI (12/2026)

| Hạng mục | Ở đâu | Ghi chú |
|---|---|---|
| Chống giật trang (CLS ≈ 0) | `public/css/app.css` (cuối file), `public/js/common.js` | Đầu trang vẽ ngay khi tải, giữ chỗ cho phần tải sau, phông dự phòng chỉnh cỡ khớp Be Vietnam Pro, preload phông chữ đậm. |
| Nén gzip/brotli | `src/server.js` (`compression`) | CSS 66 KB → ~13 KB qua mạng. |
| Nén gọn CSS/JS + tự gắn phiên bản | `src/middleware/staticAssets.js` | esbuild nén trong bộ nhớ (không sửa file gốc). Mọi `?v=…` trong HTML tự thay bằng mã băm nội dung → **không cần tăng tay `?v=`**; CSS/JS đúng mã băm được trình duyệt giữ 1 năm, HTML luôn hỏi lại. Phông chữ cache 1 năm, ảnh 1 ngày. |
| Vá thư viện | `package.json` › `overrides` | `uuid`, `glob` (đi kèm `exceljs`) → `npm audit` 0 lỗ hổng. Không chạy `npm audit fix --force` (sẽ hạ `exceljs` xuống bản cũ). |
| Giám sát + cảnh báo sự cố | `src/services/healthMonitor.js`, `/api/health/deep`, `scripts/uptime-check.js` | Máy chủ tự kiểm tra 5 phút/lần, gửi cảnh báo qua Google Chat/Discord/Slack hoặc Telegram. Xem `docs/GIAM-SAT-HE-THONG.md`. |
| Khớp Hỏi đáp chính xác hơn | `src/services/faqMatcher.js` | Bỏ từ để hỏi ("bao nhiêu", "mấy", "gồm") khi so FAQ; điểm = cosine + độ phủ từ khóa có trọng số IDF. Bộ đánh giá: 88,4% → 93,0% (chế độ không AI). |
| **Xác nhận đăng nhập qua Telegram** | Đăng nhập quản trị; *Bảo mật tài khoản*; *Tài khoản cán bộ › Chính sách* | Máy lạ → bot gửi mã 6 số + nút *Đúng là tôi / Không phải tôi* vào Telegram riêng của cán bộ; ghi nhớ máy 30 ngày; 8 mã dự phòng; bắt buộc theo nhóm (`TWO_FACTOR_REQUIRED`, mặc định Quản trị). Xem `docs/BAO-MAT.md`. |
| **Thông báo Telegram** | `src/services/changeNotifier.js`, `healthMonitor.js` | Lỗi hệ thống + cảnh báo bảo mật (đăng nhập sai/khóa/bị chặn/IP mới, tài khoản, khóa AI, tham số, xuất dữ liệu, dò bí mật) **gửi ngay**; báo cáo tình trạng + thống kê **30 phút/lần**. |
| Phiên & IP | `SESSION_IDLE_MINUTES`, `ADMIN_IP_ALLOWLIST` | Tự đăng xuất khi bỏ máy; tùy chọn chỉ cho vào quản trị từ IP của trường. |
| **Nhật ký chống sửa** | `src/services/auditSeal.js`, *Nhật ký thao tác › Niêm phong* | Chuỗi băm SHA-256 + CSDL chặn sửa/xóa + mốc niêm phong gửi Telegram; tự kiểm tra 3 giờ sáng, nút "Kiểm tra ngay". |
| **Lệnh bot Telegram** | `src/services/telegramCommands.js` | `/tinhtrang`, `/thongke`, `/cho` (nhóm vận hành), `/phien`, `/dangxuat` (chat riêng cán bộ). |
| **Báo câu hỏi chờ cán bộ** | `HANDOFF_CREATED` → Telegram | Báo ngay vào nhóm (đã che SĐT/email); quá 24 giờ nhắc trong báo cáo. |
| **Khóa phiên theo trình duyệt, chặn mật khẩu dễ đoán** | `authService.resolveToken`, `utils/passwordPolicy.js` | Mã phiên bị lấy cắp dùng ở máy khác → hủy + báo; "Matkhau@2026", "Hht123456!"… bị từ chối. |
| **Thí sinh tự xóa thông tin** | `hen.html` › *Xóa thông tin cá nhân của tôi* | Nghị định 13/2023: hủy lịch (nếu chưa diễn ra) và xóa họ tên/SĐT/email/địa chỉ; cần 4 số cuối SĐT. |
| **Gửi mã xác thực qua Zalo** | `src/services/zaloZns.js`, *Cấu hình › Gửi mã qua Zalo* | OTP đặt lịch gửi bằng tin mẫu ZBS/ZNS của Zalo OA Trường; `OTP_MODE` = `ZALO` hoặc `ZALO_SMS` (Zalo lỗi thì SMS); mã OA lưu mã hóa, tự làm mới. Xem `docs/GUI-MA-QUA-ZALO.md`. |
| **Nhắc lịch hẹn hôm trước** | `src/services/submission/appointmentReminder.js` | Chiều hôm trước gửi thí sinh tin nhắc qua Zalo/SMS (`APPOINTMENT_REMIND_*`), mỗi lịch đúng 1 lần, đổi ngày thì nhắc lại; trạng thái hiện trên danh sách lịch hẹn. |
| **Thử chịu tải** | `npm run load` | Mô phỏng N thí sinh cùng lúc; 500 người: 0% lỗi. Tệp tĩnh nén sẵn brotli/gzip giữ trong bộ nhớ. Kết quả ở `docs/GIAM-SAT-HE-THONG.md`. |
| **Truy cập cho mọi người** | axe-core (WCAG 2.1 AA) | 16 trang công khai + quản trị, máy tính + điện thoại: 0 lỗi. |
| Bộ đánh giá trợ lý | `scripts/eval-rag.js`, `test/eval/golden.jsonl` (49 câu, 10 chủ đề) | Xuất báo cáo Markdown + CSV, chia theo chủ đề/nguồn trả lời. Xem `docs/DANH-GIA-TRO-LY-AI.md`. |

## Kiểm thử

```bash
TEST_DATABASE_URL=postgres://…/hht_test npm test   # 178 test: unit + tích hợp với PostgreSQL thật (CSDL tên phải có chữ "test")
npm run eval:rag -- --label "Có AI"              # đánh giá trợ lý theo test/eval/golden.jsonl (báo cáo .md + .csv)
npm run check:uptime -- https://địa-chỉ-trang     # kiểm tra trang từ bên ngoài (mã thoát 0/1/2)
npm run report -- 2027-01-01 2027-04-30         # xuất số liệu thử nghiệm ra Excel cho báo cáo tổng kết
```

Xem thêm: `docs/KIEN-TRUC.md` (kiến trúc, luồng, quyết định thiết kế) và `docs/DU-LIEU.md` (nguồn dữ liệu, điểm cần xác minh).

## Thư viện bên thứ ba nhúng sẵn (không cần cài thêm)

- `public/js/vendor/qrcode.min.js` – qrcode-generator 1.4.4 (Kazuhiko Arase, MIT): tạo mã QR trên trình duyệt.
- `public/js/vendor/jsqr.min.js` – jsQR 1.4.0 (Apache-2.0): đọc mã QR, chỉ nạp khi bấm "Quét QR".
- Camera chỉ mở được trên HTTPS hoặc `localhost`; truy cập qua `http://IP-máy` thì dùng nút "Chọn ảnh có mã QR".

