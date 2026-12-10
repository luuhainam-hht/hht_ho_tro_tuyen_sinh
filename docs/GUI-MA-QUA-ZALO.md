# Gửi mã xác thực cho thí sinh qua Zalo

Khi đặt lịch nộp hồ sơ, thí sinh phải xác thực số điện thoại bằng mã 6 số. Ngoài SMS, hệ thống gửi được mã **qua Zalo**: thí sinh nhận tin từ Zalo Official Account (OA) của Trường ngay trong Zalo, theo số điện thoại, không cần quan tâm OA trước. Dịch vụ của Zalo cho việc này tên là **ZBS** (trước đây gọi là **ZNS** – tin thông báo theo mẫu).

| | SMS | Zalo (ZBS/ZNS) |
|---|---|---|
| Thí sinh nhận | Tin nhắn điện thoại | Tin trong Zalo, có tên + logo Trường |
| Chi phí | Thường đắt hơn, phải đăng ký brandname | Thường rẻ hơn SMS (tính theo tin, xem bảng giá hiện hành của Zalo) |
| Điều kiện | Hợp đồng nhà mạng/đại lý SMS | OA đã xác thực + mẫu tin được Zalo duyệt + nạp tiền ZBS |
| Thí sinh không dùng Zalo | Vẫn nhận | Không nhận → dùng chế độ **"Zalo trước, lỗi thì gửi SMS"** |

> Bảng giá, hồ sơ xác thực và thời gian duyệt do Zalo quy định và có thể thay đổi – kiểm tra tại trang Zalo Business / Zalo Cloud Account trước khi đăng ký.

## Bước 1. Tạo và xác thực Zalo OA của Trường

1. Vào **oa.zalo.me** bằng tài khoản Zalo của cán bộ phụ trách → **Tạo Official Account** → loại *Cơ quan/Tổ chức* (giáo dục).
2. Tên: "Trường Cao đẳng Công nghệ cao Hà Nội – Tuyển sinh" (hoặc tên Trường dùng chính thức), ảnh đại diện là logo.
3. Gửi **hồ sơ xác thực** theo yêu cầu trên trang (thường gồm quyết định thành lập / giấy phép hoạt động của Trường, giấy giới thiệu hoặc giấy ủy quyền cho người quản trị OA, CCCD người quản trị). Chờ Zalo duyệt.

Chỉ OA **đã xác thực** mới gửi được tin mẫu theo số điện thoại.

## Bước 2. Bật dịch vụ tin mẫu (ZBS) và đăng ký mẫu OTP

1. Trên trang quản lý OA / Zalo Cloud Account: đăng ký dịch vụ **ZBS (ZNS)**, nạp tiền vào tài khoản.
2. **Tạo mẫu tin** loại *OTP / xác thực*, ví dụ:

   > Mã xác thực đặt lịch nộp hồ sơ tuyển sinh của bạn là **&lt;otp&gt;**. Mã có hiệu lực trong &lt;minutes&gt; phút. Không chia sẻ mã này cho bất kỳ ai.

   - Tham số `otp`: mã 6 số (bắt buộc). `minutes`: tùy chọn.
   - Ghi lại **Mã mẫu (template_id)** – dãy số – sau khi Zalo duyệt.
3. Tin OTP được gửi cả ngày lẫn đêm (không bị giới hạn khung giờ như tin chăm sóc khách hàng).

## Bước 3. Tạo ứng dụng Zalo và liên kết với OA

1. Vào **developers.zalo.me** → **Tạo ứng dụng** (tên: HHT Tuyển sinh).
2. Trong ứng dụng: mục **Official Account** → liên kết với OA của Trường, cấp quyền gửi tin ZBS/ZNS.
3. Ghi lại **App ID** và **Khóa bí mật (Secret key)** ở mục *Thông tin ứng dụng*.

## Bước 4. Khai báo cho hệ thống

**Cách khuyên dùng (từ 12/2026) – nhập ngay trên trang quản trị, không cần sửa Render:**
*Cấu hình & nhật ký › Gửi mã qua Zalo › khung "Cấu hình API Zalo OA"*: điền **App ID**, **App Secret** (được mã hóa AES-256-GCM khi lưu, không bao giờ hiện lại), **Mã mẫu tin OTP**, **Tên tham số mã OTP**, chọn **Cách gửi mã OTP = "Zalo trước, lỗi thì SMS"** rồi bấm *Lưu cấu hình Zalo*. Có hiệu lực ngay, không cần khởi động lại.

Cách cũ vẫn dùng được (khi chưa nhập trên trang quản trị): biến môi trường `ZALO_APP_ID`, `ZALO_APP_SECRET` (Render › Environment, và `.env` trên máy). Giá trị nhập trên trang quản trị được ưu tiên hơn biến môi trường.

Khi đặt lịch, thí sinh **bắt buộc nhập Họ và tên + Số điện thoại** (xác thực bằng mã OTP gửi qua Zalo/SMS); **email không bắt buộc** (bật lại bắt buộc ở tham số "Bắt buộc email khi đặt lịch" nếu cần).

**Các tham số khác (cũng sửa được ở Tham số cấu hình › Đặt lịch nộp hồ sơ, giới hạn hồ sơ, OTP):**

| Tham số | Điền |
|---|---|
| Mã mẫu tin Zalo (template_id) | Mã mẫu ở bước 2, vd `355330` |
| Tên tham số mã OTP trong mẫu Zalo | `otp` (đúng tên khi tạo mẫu) |
| Tham số thêm cho mẫu Zalo (JSON) | Mẫu có `minutes` thì điền `{"minutes":"{minutes}"}`; không có thì để trống |
| Zalo: chế độ thử nghiệm | Bật khi mẫu đang ở trạng thái thử (chỉ gửi tới SĐT quản trị, không tính phí). Tắt khi chạy thật |

**Mã kết nối OA (refresh token)** – *Cấu hình & nhật ký › Gửi mã qua Zalo*:

1. developers.zalo.me › **Công cụ › API Explorer** → chọn loại *OA Access Token*, chọn ứng dụng và OA → **Lấy Access Token**.
2. Chép giá trị **Refresh Token**, dán vào ô *Refresh token* → **Lưu và kiểm tra**. Báo "Đã kết nối Zalo OA" là xong.

Hệ thống mã hóa mã này trước khi lưu và **tự làm mới hằng ngày**, không cần làm lại. Chỉ khi trang báo lỗi (hoặc Telegram báo "Không làm mới được mã truy cập Zalo OA") mới cần lấy mã mới và dán lại – mỗi refresh token chỉ dùng được một lần.

## Bước 5. Thử và bật

1. *Gửi mã qua Zalo* → nhập số điện thoại của bạn → **Gửi mã thử qua Zalo** → mở Zalo xem tin.
2. *Tham số cấu hình* → **Cách gửi OTP**:
   - **Zalo trước, lỗi thì gửi SMS** (khuyên dùng nếu đã có cổng SMS) – thí sinh không dùng Zalo vẫn nhận được mã.
   - **Tin Zalo** – chỉ Zalo (chưa có SMS). Thí sinh không dùng Zalo sẽ được báo gọi hotline.
3. Vào trang đặt lịch, thử một lượt.

## Nhắc lịch hẹn hôm trước (Zalo / SMS)

Chiều hôm trước ngày hẹn, hệ thống tự gửi thí sinh tin nhắc (thí sinh đã đồng ý nhận nhắc lịch khi đặt) – giảm vắng hẹn.

1. Đăng ký thêm **mẫu tin nhắc lịch** trên Zalo (loại *chăm sóc khách hàng / giao dịch*), ví dụ:
   > Chào &lt;customer_name&gt;, Trường nhắc lịch nộp hồ sơ tuyển sinh của bạn: ngày &lt;date&gt; lúc &lt;time&gt;, mã hẹn &lt;booking_code&gt;.
2. *Tham số cấu hình › Đặt lịch…*:

| Tham số | Điền |
|---|---|
| Nhắc lịch hẹn hôm trước | Bật |
| Giờ gửi tin nhắc | `17` (từ 17 giờ hôm trước) |
| Kênh nhắc lịch | `ZALO_SMS` (Zalo trước, lỗi thì SMS) / `ZALO` / `SMS` |
| Mã mẫu tin Zalo nhắc lịch | template_id của mẫu nhắc lịch |
| Tham số mẫu Zalo nhắc lịch (JSON) | Tên tham số trong mẫu → giá trị, mặc định `{"customer_name":"{name}","booking_code":"{code}","date":"{date}","time":"{time}"}`. Dùng được `{name} {code} {date} {time} {end} {address} {hotline}` |
| Nội dung SMS nhắc lịch | Không dấu, cùng các biến trên |

Mỗi lịch chỉ được nhắc **một lần** (nhiều máy chủ chạy cũng không gửi trùng); đổi sang ngày khác thì nhắc lại theo ngày mới. Trang *Lịch hẹn nộp hồ sơ* hiện "🔔 đã nhắc qua Zalo/SMS" hoặc "🔕 nhắc lịch lỗi" dưới mã hẹn; lệnh `/thongke` trên Telegram có số tin nhắc đã gửi.

## Xử lý sự cố

| Thông báo | Nguyên nhân | Cách xử lý |
|---|---|---|
| mẫu tin chưa được Zalo duyệt hoặc sai template_id | Mẫu chưa duyệt / nhập sai mã | Kiểm tra trạng thái mẫu, nhập đúng mã |
| dữ liệu mẫu tin sai (tên tham số) | Tên tham số khác với mẫu | Sửa *Tên tham số mã OTP* / *Tham số thêm* |
| đã hết hạn mức gửi trong ngày / tài khoản ZBS hết số dư | Quota hoặc tiền | Nạp tiền, xin tăng hạn mức |
| số điện thoại chưa dùng Zalo hoặc chặn tin | Thí sinh không có Zalo | Dùng chế độ "Zalo trước, lỗi thì gửi SMS" |
| Không làm mới được mã truy cập Zalo OA | Refresh token hết hạn/bị thu hồi (vd đổi khóa bí mật ứng dụng) | Lấy refresh token mới ở API Explorer, dán lại |

Mọi lần nhập mã kết nối và gửi thử đều ghi nhật ký; nhập mã kết nối mới được báo Telegram ngay.
