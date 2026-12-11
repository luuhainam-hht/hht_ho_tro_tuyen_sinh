# Hướng dẫn: Đội ngũ tư vấn trên trang Liên hệ

Trang **Liên hệ** có mục **"Đội ngũ tư vấn tuyển sinh"**: mỗi cô/thầy là một thẻ gồm ảnh, chức danh, số gọi, nút Zalo và một dòng giới thiệu. Trợ lý AI cũng đọc số điện thoại từ đây khi thí sinh hỏi "số cô tư vấn".

Ai làm gì:

| Việc | Phòng Tuyển sinh / Quản trị | Cô/thầy tư vấn (được gắn tài khoản) |
|---|---|---|
| Thêm / xóa cán bộ | ✓ | – |
| Ẩn / hiện, sắp xếp thứ tự | ✓ | – |
| Gắn tài khoản cho cô/thầy | ✓ | – |
| Sửa tên, chức danh, số gọi, số Zalo, email, giới thiệu | ✓ | ✓ (thẻ của mình) |
| Đổi / xóa ảnh | ✓ | ✓ (thẻ của mình) |

## 1. Phòng Tuyển sinh: thiết lập một lần

1. Đăng nhập trang Quản trị, mở tab **Đội ngũ tư vấn**.
2. Sáu thẻ cũ (Cô Thương, Cô Vui, Cô Lan Phương, Cô Trang, Thầy Huấn, Cô Trà My) đã được chuyển sang tự động. Thẻ chưa có ảnh hiện chữ viết tắt.
3. Mỗi cô/thầy cần **một tài khoản đăng nhập** (Quản trị hệ thống tạo ở tab Tài khoản, vai trò *Cán bộ tư vấn*).
4. Ở thẻ của từng người, bấm **Sửa** › chọn tài khoản ở mục **"Tài khoản tự cập nhật thẻ này"** › **Lưu**. Thẻ đổi từ nhãn vàng "Chưa gắn tài khoản" sang "Tự sửa: tên đăng nhập".
5. Gửi cho cô/thầy tên đăng nhập + mật khẩu tạm và đường dẫn trang Quản trị. Từ đây các cô tự cập nhật, Phòng Tuyển sinh không phải làm thay.

Việc thường ngày:
- **Thêm ảnh nhanh:** bấm **Thêm ảnh / Đổi ảnh** ngay dưới ảnh của thẻ.
- **Tạm nghỉ, không muốn hiện:** bấm **Ẩn** (không mất dữ liệu, bấm **Hiện** để bật lại). Chỉ bấm **Xóa** khi người đó nghỉ hẳn.
- **Sắp xếp:** bấm ↑ ↓. Trang Liên hệ hiện theo đúng thứ tự này.
- **Thêm người mới:** bấm **Thêm cán bộ tư vấn**.

## 2. Cô/thầy tư vấn: tự cập nhật thẻ của mình

1. Đăng nhập trang Quản trị bằng tài khoản được cấp (lần đầu hệ thống yêu cầu đổi mật khẩu).
2. Mở tab **Đội ngũ tư vấn**. Bên phải là **bản xem trước** đúng như trên trang Liên hệ.
3. **Đổi ảnh:** bấm **Thêm ảnh / Đổi ảnh**. Trên điện thoại có thể chụp ngay. Ảnh tự cắt vuông và thu nhỏ, nên chọn ảnh chân dung, mặt ở giữa khung.
4. **Sửa thông tin:** bấm **Sửa thông tin** để đổi chức danh, số gọi, số Zalo (để trống nếu Zalo trùng số gọi), email, giới thiệu ngắn (tối đa 300 ký tự).
5. Bấm **Lưu**: trang Liên hệ và trợ lý AI cập nhật ngay.

Nếu tab báo *"Tài khoản của bạn chưa được gắn với thẻ nào"*: nhờ Phòng Tuyển sinh làm bước 4 ở mục 1.

## 3. Ghi chú kỹ thuật (cho người bảo trì)

- Dữ liệu ở bảng `contact_cards` và ảnh ở bảng `contact_card_photos`. Ảnh lưu thẳng trong PostgreSQL (≤ 512 KB/ảnh, thường khoảng 50–80 KB), nên không mất khi deploy lại và được sao lưu cùng CSDL.
- API công khai: `GET /api/handbook/contact-cards`, ảnh `GET /api/handbook/contact-cards/:id/photo?v=…`. Đổi ảnh là đổi `v`, nên cache trình duyệt không giữ ảnh cũ.
- API quản trị: `/api/admin/contact-cards` (quyền `CONTACT_CARD_MANAGE`: Quản trị, Phòng Tuyển sinh) và `/api/admin/contact-cards/me` (quyền `CONTACT_CARD_SELF`: mọi cán bộ, chỉ thẻ đã gắn với mình).
- Máy chủ chỉ nhận JPG/PNG/WebP thật (kiểm tra chữ ký tệp). Mọi thao tác ghi vào **Nhật ký thao tác** (loại "Thẻ cán bộ tư vấn").
- Nhóm liên hệ cũ "Hotline tuyển sinh" được chuyển sang thẻ **một lần** khi khởi động bản mới. Các dòng cũ chỉ bị ẩn, không bị xóa.


## 4. Nâng cấp 12/2026 – Phòng Tuyển sinh tự cấu hình toàn bộ trang tuyển sinh

| Việc cần làm | Vào đâu (trang quản trị) |
|---|---|
| Câu hỏi nhanh dưới ô hỏi ở trang chủ (tự lấy câu thí sinh hỏi nhiều; ẩn câu không phù hợp, câu nhập tay) | **Hỏi đáp (FAQ)** – khung "Câu hỏi nhanh ở trang chủ" ở đầu tab |
| Giới thiệu chi tiết ngành: mô tả, điểm nổi bật, cơ hội việc làm, chương trình học, kỹ năng, cơ sở vật chất, thu nhập khởi điểm, tuyển dụng ngay, hình thức đào tạo, ảnh bìa + thư viện ảnh, nội dung học từng hệ | **Ngành học › Sửa** – khung "Giới thiệu chi tiết ngành" và hàng "Nội dung học ở hệ này" trong bảng theo hệ |
| Sơ đồ cây Lộ trình học tập (hệ nào học tiếp lên hệ nào) | **Thông tin tuyển sinh › Hệ tuyển sinh › Sửa** – mục "Học tiếp lên hệ nào" |
| Đăng tin tức tuyển sinh (ảnh bìa, chèn ảnh, ghim, hẹn giờ đăng) | **Tin tức tuyển sinh** |
| Câu hỏi khảo sát gợi ý ngành 2 tầng | **Câu hỏi khảo sát** |
| Tư vấn với cán bộ: ai nhận tư vấn, tư vấn hệ nào, tối đa bao nhiêu người, san sẻ khi quá tải | **Phân công tư vấn**. Yêu cầu của thí sinh hiện ở **Câu hỏi chờ cán bộ** (cán bộ tích "Chỉ yêu cầu giao cho tôi") |
| Báo cáo cho lãnh đạo (so sánh kỳ trước, phễu, chỉ tiêu theo khoa/ngành, hiệu suất tư vấn, in PDF) | **Báo cáo lãnh đạo** (Lãnh đạo, Phòng Tuyển sinh, Quản trị) |
| Thí sinh đăng ký xét tuyển trực tuyến (chỉ họ tên, SĐT đã xác thực OTP, email, địa chỉ, 1–3 nguyện vọng – không nhận ảnh/CCCD): gọi xác nhận, đổi trạng thái, ghi chú, xuất Excel/CSV | **Đăng ký xét tuyển** (Phòng Tuyển sinh, Cán bộ tư vấn, Lãnh đạo, Quản trị). Trang công khai: `/dang-ky-xet-tuyen.html` |
| Nhập/sửa dữ liệu hàng loạt bằng file Excel, bảng dán hoặc yêu cầu bằng lời (ngành, học phí, hỗ trợ, kinh phí nhập học, hỏi đáp): xem trước từng dòng thêm mới / cập nhật (cũ → mới) / lỗi, sửa, chọn rồi Nạp | **Nhập liệu AI** (Phòng Tuyển sinh, Quản trị). Yêu cầu bằng lời cần khóa AI |
| Đổi mã ngành, mã nghề; hỗ trợ học phí chỉ áp dụng một số hệ (vd CĐ được giảm, Liên thông không) | **Ngành học › Sửa** |
| Kéo thả vị trí từng ô, chỉnh khoảng cách tầng/ngang, độ rộng ô của sơ đồ lộ trình | **Lộ trình học tập** › Xem trước (kéo ô, nhấp đúp để trả về chỗ cũ) › **Lưu bố cục** |
| Mốc nhận bằng theo tuổi trên sơ đồ cây lộ trình (vd Hệ 9+: 17 tuổi TC, 18 THPT, 19 CĐ, 20 ĐH) | **Lộ trình học tập** – cột "Các mốc" |
| So sánh ngành (thí sinh bấm "+ So sánh" ở 2–3 ngành) | Không cần cấu hình: lấy từ dữ liệu ở **Ngành học › Sửa**. Trang công khai: `/so-sanh-nganh.html` |
| Gửi OTP qua Zalo OA (App ID, App Secret, mẫu tin) | **Cấu hình & nhật ký › Gửi mã qua Zalo** (Quản trị hệ thống) |

**San sẻ tải tư vấn:** mỗi cán bộ có "Tối đa N người" = số yêu cầu đang mở nhận cùng lúc. Thí sinh chọn cô A mà cô A đã đủ N người → yêu cầu tự chuyển cho cán bộ **cùng tư vấn hệ đó** đang ít việc nhất (nếu bật "Tự san sẻ" và cô A cho phép san sẻ). Thí sinh được báo rõ đã chuyển cho ai. Phòng Tuyển sinh bấm **San sẻ bớt** để chuyển phần vượt mức có sẵn, hoặc giao tay từng yêu cầu ở tab Câu hỏi chờ cán bộ. Gắn thẻ cán bộ với tài khoản (tab Đội ngũ tư vấn) để cán bộ tự thấy yêu cầu của mình.
