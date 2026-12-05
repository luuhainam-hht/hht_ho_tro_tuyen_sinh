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
