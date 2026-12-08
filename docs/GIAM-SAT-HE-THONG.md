# Giám sát hệ thống và cảnh báo sự cố

Tài liệu cho người vận hành HHT Tuyển sinh trong mùa tuyển sinh. Mục tiêu là biết ngay khi trang bị sập, cơ sở dữ liệu lỗi hoặc AI hết hạn mức, không phải chờ thí sinh báo.

## 1. Hệ thống có 2 lớp giám sát

| Lớp | Phát hiện được | Không phát hiện được |
|---|---|---|
| **Tự giám sát** (trong máy chủ, kiểm tra mỗi phút; lỗi 500 báo ngay khi xảy ra) | CSDL lỗi hoặc chậm, AI lỗi nhiều (hết hạn mức, khóa sai), việc nền lỗi/kẹt | Máy chủ tắt hẳn, mất mạng, hết tiền hosting |
| **Giám sát ngoài** (UptimeRobot hoặc máy khác) | Mọi trường hợp không vào được trang | Lỗi AI (trang vẫn chạy) |

Nên bật **cả hai**.

## 2. Bật cảnh báo từ máy chủ

Thêm vào `.env` (hoặc biến môi trường trên Render), rồi khởi động lại máy chủ. Chọn một hoặc cả hai kênh.

**Google Chat / Discord / Slack**: tạo webhook cho phòng chat của nhóm vận hành và dán địa chỉ vào:

```
ALERT_WEBHOOK_URL=https://chat.googleapis.com/v1/spaces/.../messages?key=...&token=...
```

**Telegram**:
1. Nhắn `@BotFather` lệnh `/newbot` và làm theo hướng dẫn để lấy token.
2. Muốn nhận ở **nhóm**: thêm bot vào nhóm vận hành → bot tự trả lời *Chat ID* của nhóm (bắt đầu bằng `-100`); hoặc gõ `/chatid` trong nhóm. Muốn nhận **riêng**: lấy id cá nhân qua `@userinfobot` và nhắn Start cho bot trước. Nhận cả hai nơi: ghi cả hai, phân tách bằng dấu phẩy (`6964283955,-1001234567890`).

```
ALERT_TELEGRAM_BOT_TOKEN=123456:ABC...
ALERT_TELEGRAM_CHAT_ID=-1001234567890
ALERT_REPEAT_MINUTES=60      # còn lỗi thì nhắc lại sau 60 phút (tối thiểu 15)
```

Tin cảnh báo có dạng:

```
🟡 CẢNH BÁO – https://tuyensinh.hht.edu.vn (14:05 6/12/2026)
- AI lỗi 8/10 lượt trong 15 phút (lỗi gần nhất: hết hạn mức / gọi quá nhanh)
```

Khi hết lỗi, hệ thống gửi thêm tin "✅ … đã hoạt động bình thường trở lại".

**Nhịp thông báo Telegram** (chi tiết ở `docs/BAO-MAT.md` mục 4):
- **Có lỗi → gửi ngay**, không chờ: lỗi 500 (kèm đường dẫn + mã lỗi), CSDL/AI hỏng, cảnh báo bảo mật. Cùng một lỗi chỉ báo lại sau 10 phút.
- **Thí sinh gửi câu hỏi chờ cán bộ → báo ngay** vào nhóm (không kèm SĐT/email; tắt bằng `NOTIFY_HANDOFFS`); câu quá 24 giờ chưa ai nhận được nhắc trong báo cáo định kỳ. Gõ `/cho` trong nhóm để xem danh sách.
- **Không lỗi → báo cáo 30 phút/lần** "🟢 hoạt động bình thường" kèm thống kê. Không nhận được báo cáo nghĩa là máy chủ đã ngừng → kiểm tra ngay.

Bot dùng chung token này để gửi mã xác nhận đăng nhập cho cán bộ. Bot nhận tin (nút bấm, liên kết) chỉ ở bản production; máy thử nghiệm cần thì đặt `TELEGRAM_POLLING=true` và tạm dừng bản Render.

**Ngưỡng cảnh báo** (trong `src/services/healthMonitor.js`):
- 🔴 **Sự cố**: không kết nối được cơ sở dữ liệu.
- 🟡 **Cảnh báo**: một trong các trường hợp sau.
  - CSDL phản hồi chậm hơn 1,5 giây.
  - AI lỗi từ 50% số lượt trở lên trong 15 phút (tính khi có ít nhất 3 lượt).
  - Có việc nền lỗi trong 24 giờ, hoặc việc nền chạy quá 30 phút.

## 3. Bật giám sát ngoài với UptimeRobot (miễn phí)

1. Đăng ký tài khoản tại uptimerobot.com, bấm **New monitor**.
2. Monitor type chọn **HTTP(s)**. URL là `https://<địa chỉ trang>/api/health/deep`. Interval: 5 minutes.
3. Mục **Alert contacts**: thêm email, hoặc Telegram/Slack nếu muốn.
4. Lưu lại.

`/api/health/deep` trả mã **503** khi CSDL hỏng và **200** trong các trường hợp còn lại, nên UptimeRobot chỉ báo khi trang thật sự không dùng được. Lỗi phía AI do lớp tự giám sát báo.

## 4. Kiểm tra bằng script (máy Windows khác máy chủ)

```bat
node scripts\test-alert.js          :: gửi 1 tin thử qua kênh trong .env
node scripts\uptime-check.js https://tuyensinh.hht.edu.vn
node scripts\uptime-check.js https://tuyensinh.hht.edu.vn --alert
```

Thêm `--alert` thì script gửi cảnh báo qua `ALERT_*` trong `.env` khi có lỗi. Mã thoát của script: `0` bình thường, `1` cảnh báo, `2` sự cố.

Để chạy định kỳ bằng **Task Scheduler** của Windows:
1. Mở Task Scheduler, chọn **Create Basic Task**, đặt tên "Kiểm tra trang tuyển sinh".
2. Trigger chọn **Daily**. Sau khi tạo xong, mở Properties › Triggers và chọn **Repeat task every 5 minutes**.
3. Action chọn **Start a program**.
   - Program: `node`
   - Arguments: `scripts\uptime-check.js https://tuyensinh.hht.edu.vn --alert`
   - Start in: thư mục dự án

## 5. Xem nhanh tình trạng

Trên trang quản trị: **Cấu hình & nhật ký › Tình trạng hệ thống** (tài khoản Quản trị) có bảng tình trạng, kênh cảnh báo đang bật và nút **Gửi tin thử**. Khi có sự cố, đầu trang **Tổng quan** hiện dòng cảnh báo màu vàng.

Ngoài trang quản trị có thể mở thẳng:

Mở `https://<địa chỉ trang>/api/health/deep`, kết quả có dạng:

```json
{"status":"ok","problems":[],"dbLatencyMs":3,"llm":{"configured":true,"calls15m":42,"errors15m":1},
 "jobs":{"failed24h":0,"stuck":0},"alertChannels":["telegram"],"uptimeSeconds":86400}
```

`alertChannels` rỗng nghĩa là chưa cấu hình kênh cảnh báo nào.

## Thử chịu tải

```
npm run load                                   # máy local: 50 người cùng lúc, 30 giây
npm run load -- --users 300 --seconds 60       # nhiều hơn
npm run load -- --url https://<máy thử nghiệm> --users 200
```

Trên PowerShell, `npm` có thể bỏ mất `--` → dùng dạng số trơn: `npm run load 200 60` (200 người, 60 giây). Chạy máy chủ trước ở cửa sổ khác (`npm start`), công cụ báo rõ nếu chưa chạy.

Máy chủ local dùng CSDL đám mây (Neon) thì mỗi lượt đi–về CSDL tốn 20–300 ms tùy mạng, nên đo trên máy cá nhân chậm hơn trên Render (Render và Neon cùng trung tâm dữ liệu). Mỗi câu hỏi của thí sinh nay chỉ cần **3 lượt** đi–về CSDL (trước 12): đọc phiên + phiên bản kho + token trong 1 câu, ghi hỏi–đáp trong 1 câu. Đo với CSDL giả lập trễ 60 ms mỗi lượt đi–về (giống Neon), 200 người cùng lúc:

| Phiên bản | Hỏi trợ lý p50 | Tạo phiên chat p50 | Yêu cầu/giây |
|---|---|---|---|
| Trước (12 lượt/câu, 10 kết nối) | 9,2 giây | 2,1 giây | 57 |
| Sau (3 lượt/câu, gom NOTIFY, 20 kết nối) | **0,59 giây** | 0,30 giây | 334 |

Vector câu hỏi được nhớ 6 giờ nên câu hỏi lặp lại không tốn lượt embed của AI (gói miễn phí Gemini ~100 lượt/phút).

Mỗi "người" mở trang chủ → xem thông tin → mở khung chat → hỏi 1 câu → đọc 0,5–2 giây → lặp lại. Kết quả in thời gian phản hồi p50/p95/p99 và tỉ lệ lỗi; đạt khi lỗi < 1% và p95 < 2 giây.

Kết quả đo 12/2026 (máy 2 nhân, máy chủ và công cụ đo chạy chung, câu hỏi có trong Hỏi đáp, không gọi AI):

| Số người cùng lúc | Yêu cầu/giây | p95 trang chủ | p95 hỏi trợ lý | Lỗi |
|---|---|---|---|---|
| 100 | ~280 | 12 ms | 25 ms | 0% |
| 500 | ~570–630 | 44–73 ms | 1,6–2,0 giây | 0% |

Câu hỏi phải gọi AI chậm hơn theo tốc độ nhà cung cấp AI (thường 1–4 giây) – không phụ thuộc máy chủ.

Lưu ý: máy chủ giới hạn tần suất theo IP, nên chạy từ một máy sẽ gặp 429 (bảo vệ chống spam hoạt động đúng). Đo năng lực thật trên máy thử nghiệm với `RATE_LIMIT_ENABLED=false` – **không** tắt trên bản thật.

