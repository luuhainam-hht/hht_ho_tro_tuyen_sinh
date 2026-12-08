# Bảo mật hệ thống HHT Tuyển sinh

Tài liệu dành cho Quản trị hệ thống và cán bộ: các lớp bảo vệ, cách liên kết Telegram để xác nhận đăng nhập, xử lý khi mất điện thoại, và thông báo qua Telegram.

## 1. Các lớp bảo vệ

| Lớp | Bảo vệ khỏi | Ở đâu |
|---|---|---|
| **Xác nhận đăng nhập qua Telegram** | Lộ mật khẩu (bị nhìn trộm, lừa đảo, dùng lại mật khẩu cũ) | Máy lạ đăng nhập → bot gửi mã 6 số + nút **✅ Đúng là tôi / 🚫 Không phải tôi** vào Telegram riêng của cán bộ. Bắt buộc với nhóm chọn ở *Tài khoản cán bộ › Chính sách* (mặc định: Quản trị hệ thống) |
| Ghi nhớ máy 30 ngày | Phiền phức khi dùng máy cố định | Tích *Ghi nhớ máy này* → 30 ngày không hỏi lại; đổi mật khẩu / bấm *Quên mọi máy* là mất hiệu lực |
| Khóa tạm khi đăng nhập sai | Dò mật khẩu | 5 lần sai → khóa 15 phút (sai mã cũng tính); bấm *Không phải tôi* → khóa 60 phút + đăng xuất mọi nơi |
| Giới hạn tần suất | Dò mật khẩu từ nhiều tài khoản, spam | 10 lần đăng nhập / 15 phút / IP; chat, đặt lịch, OTP có giới hạn riêng |
| Phiên đăng nhập | Máy dùng chung, quên đăng xuất, **bị lấy cắp mã phiên** | Hết hạn sau 8 giờ, **tự hết sau 120 phút không thao tác**; đổi mật khẩu → đăng xuất thiết bị khác; **phiên chỉ dùng được trên đúng loại trình duyệt + hệ điều hành đã đăng nhập** – bị dùng ở máy khác thì hủy ngay + báo Telegram (`SESSION_BIND_BROWSER`) |
| Mật khẩu | Dò mật khẩu, lộ cơ sở dữ liệu | **Chặn mật khẩu dễ đoán** ("Matkhau@2026", "Hht123456!", "Admin2026", dãy số…); băm bcrypt; mã xác nhận, mã dự phòng, thẻ ghi nhớ máy chỉ lưu dạng băm; khóa AI mã hóa AES-256-GCM |
| Nhật ký thao tác | Chối bỏ trách nhiệm, **xóa dấu vết** | Mọi đăng nhập, mọi thay đổi, mọi lần xuất dữ liệu. **Niêm phong chuỗi băm + CSDL chặn sửa/xóa** (mục 7) |
| Quyền của thí sinh | Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân | Thí sinh tự xóa họ tên/SĐT/email/địa chỉ của lịch hẹn ở trang Tra cứu lịch hẹn (cần 4 số cuối SĐT); dữ liệu cũ tự ẩn danh theo `DATA_RETENTION_DAYS` |
| **Thông báo Telegram** | Sự cố, thay đổi trái phép không ai biết | Lỗi + cảnh báo bảo mật **gửi ngay**; còn lại gom báo cáo **30 phút/lần** (mục 4) |
| Bộ lọc khung chat | Dò lời nhắc hệ thống, mật khẩu, khóa API | Từ chối ngay, không gửi cho AI; ghi nhật ký + báo Telegram ngay |
| Trình duyệt | XSS, nhúng trang lừa đảo, CSRF | CSP chặt, HSTS, chặn yêu cầu từ trang lạ, Permissions-Policy, API quản trị không lưu bộ nhớ đệm |
| Tệp tải lên | Tệp độc đổi đuôi (.exe → .pdf) | Kiểm tra nội dung thật khớp đuôi tên |
| Giới hạn IP (tùy chọn) | Đăng nhập quản trị từ ngoài trường | Biến `ADMIN_IP_ALLOWLIST` (mục 5) |

Vì sao Telegram thay cho ứng dụng Authenticator: không phải cài thêm ứng dụng, không lỗi lệch giờ, có nút **Không phải tôi** để chặn kẻ gian ngay lúc họ đang đăng nhập, và mọi người trong trường đều đã dùng Telegram. Mã chỉ gửi vào đúng tài khoản Telegram đã liên kết; người khác bấm nút cũng bị từ chối.

## 2. Hướng dẫn cán bộ: liên kết Telegram (1 lần, 1 phút)

1. Đăng nhập trang quản trị. Tài khoản thuộc nhóm bắt buộc sẽ tự hiện màn hình liên kết; tài khoản khác bấm **Bảo mật tài khoản** ở góc trên → **Liên kết Telegram**.
2. Bấm **Mở Telegram** (trên máy tính) hoặc quét mã QR bằng điện thoại → Telegram mở bot của trường → bấm **Start / Bắt đầu**.
3. Bot trả lời "Đã liên kết…", trang quản trị tự chuyển sang bước tiếp theo.
4. **Lưu 8 mã dự phòng** (in ra giấy hoặc tải .txt). Mỗi mã dùng 1 lần khi không mở được Telegram.

Từ lần sau, trên máy lạ: nhập mật khẩu → mở Telegram → bấm **✅ Đúng là tôi** (trang tự vào) **hoặc** gõ mã 6 số bot gửi. Mã hết hạn sau 5 phút.

> Thấy tin xác nhận mà **không phải bạn đang đăng nhập** → bấm **🚫 Không phải tôi**: hệ thống chặn lượt đó, khóa tài khoản 60 phút, đăng xuất mọi nơi và báo Quản trị. Sau đó đổi mật khẩu.

> Lưu ý vận hành: bot chỉ nhận tin ở **một** máy chủ (mặc định là bản production trên Render). Chạy thử trên máy cá nhân mà cần nút bấm/liên kết thì đặt `TELEGRAM_POLLING=true` và tạm dừng bản Render (nếu không Telegram báo xung đột 409).

## 3. Mất điện thoại / không mở được Telegram

| Trường hợp | Cách xử lý |
|---|---|
| Còn mã dự phòng | Gõ 1 mã dự phòng vào ô mã xác nhận; sau đó *Bảo mật tài khoản* → *Liên kết lại Telegram* trên điện thoại mới |
| Đổi điện thoại nhưng vẫn giữ tài khoản Telegram | Không cần làm gì – Telegram đăng nhập lại là dùng tiếp |
| Hết mã dự phòng (cán bộ thường) | Quản trị vào *Tài khoản cán bộ* → *Thao tác* → **Gỡ liên kết Telegram (mất điện thoại)** sau khi xác minh đúng người. Thao tác được báo Telegram ngay |
| Quản trị duy nhất mất cả Telegram và mã dự phòng | Người có quyền vào máy chủ chạy: `node scripts/reset-admin-password.js admin --reset-2fa` (cấp mật khẩu tạm + gỡ liên kết; ghi nhật ký) |
| Bot Telegram ngừng hoạt động | Trang báo "chưa gửi được mã" → dùng mã dự phòng. Nếu chưa cấu hình bot thì hệ thống tự bỏ yêu cầu xác nhận (để không khóa mất quản trị) |

## 4. Thông báo qua Telegram

Cấu hình kênh (bot + chat id) theo `docs/GIAM-SAT-HE-THONG.md`.

**Gửi NGAY (vài giây), không chờ:**

| Nhóm | Ví dụ |
|---|---|
| ❌ Lỗi hệ thống | lỗi 500 (kèm đường dẫn, mã lỗi), mất kết nối CSDL, AI lỗi liên tục, việc nền hỏng, máy chủ khởi động lại |
| 🚨 Đăng nhập đáng ngờ | "3 lần đăng nhập sai – tài khoản admin · IP 1.2.3.4", bị khóa, tên không tồn tại, **bị chặn bằng nút Không phải tôi**, đăng nhập từ **IP mới** |
| 🔐 Tài khoản & bảo mật | tạo/xóa/đổi vai trò tài khoản, cấp mật khẩu, đổi mật khẩu, liên kết/gỡ Telegram, quên máy, thêm/xóa khóa AI, sửa tham số (cũ → mới) |
| 📤 Xuất dữ liệu | xuất lịch hẹn, báo cáo Excel, nhật ký, mật khẩu tạm |
| 🕵️ Dò bí mật | câu hỏi dò mật khẩu/khóa API trong khung chat |

Cùng một lỗi lặp lại chỉ báo 1 lần / 10 phút (tối đa 20 tin lỗi / giờ) để không bị "dội" tin.

**Báo cáo định kỳ 30 phút/lần** (kể cả khi không có gì – để biết hệ thống còn sống):

```
🟢 HHT Tuyển sinh – báo cáo 14:30: hoạt động bình thường
⏱ Chạy liên tục 3 giờ 5 phút · CSDL 4 ms
💬 Thí sinh hỏi 42 câu (AI trả lời 95%) · 📅 3 lịch hẹn mới · 🤖 AI gọi 40 lần, lỗi 0
👤 Đăng nhập: tuvan1, tuvan2
✏️ Thay đổi nội dung: tuvan1 sửa ngành #CNTT
```

Chu kỳ đổi ở *Tài khoản cán bộ › Chính sách* (`NOTIFY_DIGEST_MINUTES`, tối thiểu 10). Các tùy chọn *Báo đăng nhập* (mọi cán bộ / chỉ Quản trị + Lãnh đạo / tắt) và *Báo thay đổi nội dung* quyết định dòng 👤/✏️ trong báo cáo. Gửi lỗi (mất mạng) thì lượt sau gửi lại, không mất tin.

**Gặp tin lạ cần làm gì?**
- Đăng nhập sai nhiều lần từ IP lạ → không cần làm gì nếu tài khoản đã liên kết Telegram; nếu chưa, đổi mật khẩu và liên kết.
- "⚠️ IP MỚI" mà không phải bạn → *Tài khoản cán bộ* → *Đăng xuất khỏi mọi thiết bị* + cấp mật khẩu mới.
- Thay đổi tham số/tài khoản không ai nhận làm → xem *Nhật ký thao tác* (chi tiết từ → đến), khóa tài khoản liên quan.
- Không nhận được báo cáo 30 phút → máy chủ có thể đã ngừng; kiểm tra Render / chạy `node scripts/uptime-check.js`.

## 5. Giới hạn IP trang quản trị (tùy chọn, mạnh nhất)

Chỉ cho đăng nhập quản trị từ mạng của trường. Thêm vào `.env` (hoặc Environment trên Render):

```
ADMIN_IP_ALLOWLIST=113.190.10.5, 14.160.0.0/16
```

- Ghi IP tĩnh của trường (hỏi bộ phận mạng) hoặc dải IP, phân tách bằng dấu phẩy. Hỗ trợ IPv4, IPv6, dải CIDR.
- Trang công khai (thí sinh) không bị ảnh hưởng.
- Cẩn thận: IP nhà mạng của trường đổi thì sẽ không vào được quản trị → sửa biến môi trường trên Render.

## 6. Việc nên làm định kỳ

- Đổi token bot Telegram nếu từng bị lộ (`/revoke` với @BotFather), cập nhật `.env` và Render.
- Mỗi tháng xem *Tài khoản cán bộ*: khóa tài khoản người đã nghỉ, kiểm tra ai chưa liên kết Telegram.
- `npm audit` khi cập nhật thư viện; chạy `npm test` trước khi đưa lên Render.

## 7. Nhật ký chống sửa (niêm phong)

Ba lớp, để không ai – kể cả người nắm quyền cao nhất cơ sở dữ liệu – sửa hay xóa nhật ký mà không bị phát hiện:

1. **CSDL chặn**: lệnh sửa (`UPDATE`), xóa (`DELETE`), xóa sạch (`TRUNCATE`) bảng nhật ký đều bị từ chối. Xóa tài khoản cán bộ vẫn được (nhật ký giữ mã người làm).
2. **Chuỗi băm SHA-256**: mỗi dòng mang mã băm của dòng trước + nội dung dòng này. Sửa/xóa/chèn một dòng ở giữa → đứt chuỗi từ dòng đó.
3. **Mốc trên Telegram**: mỗi báo cáo 30 phút có dòng `🔏 Niêm phong nhật ký: #1234 · ab12cd34ef56`. Kẻ gian có tính lại cả chuỗi thì cũng không sửa được tin đã gửi Telegram → đối chiếu là lộ.

Kiểm tra: tự động 3 giờ sáng mỗi ngày, hoặc *Nhật ký thao tác* → **Kiểm tra ngay** (Quản trị, Lãnh đạo). Phát hiện bất thường → cảnh báo Telegram ngay ("NHẬT KÝ THAO TÁC BỊ SỬA/XÓA") kèm dòng bị ảnh hưởng.

Đối chiếu thủ công khi nghi ngờ: tìm tin báo cáo Telegram cũ, lấy số `#` và 12 ký tự; trang *Nhật ký thao tác* phải còn dòng đó với cùng mã (hệ thống tự so mốc Telegram gần nhất).

## 8. Lệnh bot Telegram

| Lệnh | Gõ ở đâu | Việc |
|---|---|---|
| `/tinhtrang` | Nhóm nhận thông báo; chat riêng của Quản trị/Lãnh đạo/Phòng TS | Máy chủ, CSDL, AI đang thế nào |
| `/thongke` | như trên | Số liệu hôm nay: cuộc trò chuyện, tỉ lệ trả lời được, câu hỏi chờ cán bộ, lịch hẹn, AI |
| `/cho` | như trên | Câu hỏi thí sinh đang chờ cán bộ (đã che SĐT/email), câu quá 24 giờ có ⏰ |
| `/phien` | Chat riêng của mọi cán bộ đã liên kết | Các phiên đăng nhập đang mở của mình (trình duyệt, IP, giờ) |
| `/dangxuat` | như trên | **Khẩn cấp**: đăng xuất mọi nơi + quên mọi máy đã nhớ (mất máy, nghi lộ mật khẩu) |
| `/chatid`, `/lenh` | Mọi nơi | Xem chat id / danh sách lệnh |

Nhóm lạ gõ lệnh: bot im lặng. Bot không bao giờ trả SĐT/email thí sinh, mật khẩu, khóa API.

