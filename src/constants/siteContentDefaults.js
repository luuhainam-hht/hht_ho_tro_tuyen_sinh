'use strict';
/**
 * Chữ trên các trang công khai mà Phòng Tuyển sinh / Quản trị sửa được (Quản trị › Nội dung trang web).
 * Mỗi mục: key (khóa, dùng trong HTML qua data-cms="key"), page (nhóm trên trang quản trị), label, type, value (mặc định).
 *  - text      : một dòng
 *  - textarea  : đoạn văn
 *  - lines     : mỗi dòng một mục (nút gợi ý, dòng thông tin…)
 *  - cards     : mỗi dòng "Tiêu đề | Mô tả | Đường dẫn" (thẻ lối tắt trang chủ)
 * Ô để trống trên trang quản trị = dùng lại chữ mặc định ở đây.
 *
 * Trang "Giới thiệu" (thanh-vien.html – sản phẩm và nhóm thực hiện) cố ý KHÔNG có ở đây: nội dung cố định theo hồ sơ đề tài.
 */
const PAGES = Object.freeze({
  layout: 'Đầu trang, menu & chân trang',
  home: 'Trang chủ',
  nganh: 'Ngành học & chi tiết ngành',
  'tin-tuc': 'Tin tức tuyển sinh',
  'lo-trinh': 'Lộ trình học tập',
  'goi-y-nganh': 'Gợi ý ngành (khảo sát)',
  'lien-he': 'Liên hệ & tư vấn với cán bộ',
  'ho-so': 'Hồ sơ',
  'lich-tuyen-sinh': 'Lịch tuyển sinh',
  'cam-nang': 'Hỏi đáp',
  'huong-dan-dang-ky': 'Hướng dẫn đăng ký',
  'dat-lich': 'Đặt lịch nộp hồ sơ',
  hen: 'Tra cứu lịch hẹn',
  'nguon-du-lieu': 'Nguồn dữ liệu',
});

const T = (key, page, label, value, type = 'text', hint = '') => ({ key, page, label, value, type, hint });
const head = (page, title, lede) => [T(`${page}.title`, page, 'Tiêu đề trang', title), T(`${page}.lede`, page, 'Lời giới thiệu dưới tiêu đề', lede, 'textarea')];

const SITE_CONTENT_DEFAULTS = [
  // ---- Đầu trang / menu / chân trang ----
  T('nav.home', 'layout', 'Menu: Trang chủ', 'Trang chủ'),
  T('nav.majors', 'layout', 'Menu: Ngành học', 'Ngành học'),
  T('nav.news', 'layout', 'Menu: Tin tức', 'Tin tức'),
  T('nav.docs', 'layout', 'Menu: Hồ sơ', 'Hồ sơ'),
  T('nav.schedule', 'layout', 'Menu: Lịch tuyển sinh', 'Lịch tuyển sinh'),
  T('nav.faq', 'layout', 'Menu: Hỏi đáp', 'Hỏi đáp'),
  T('nav.recommend', 'layout', 'Menu: Gợi ý ngành', 'Gợi ý ngành'),
  T('nav.roadmap', 'layout', 'Menu: Lộ trình học', 'Lộ trình học'),
  T('nav.contact', 'layout', 'Menu: Liên hệ', 'Liên hệ'),
  T('header.cta', 'layout', 'Nút nổi bật đầu trang', 'Đặt lịch nộp hồ sơ'),
  T('chat.launcher', 'layout', 'Nút mở trợ lý ảo (góc màn hình)', 'Tư vấn tuyển sinh'),
  T('footer.address', 'layout', 'Chân trang: địa chỉ Trung tâm Tuyển sinh', 'Trung tâm Tuyển sinh & Giải quyết việc làm: tầng 1 nhà A, Cơ sở 1, Phố Nhuệ Giang, Phường Xuân Phương, TP. Hà Nội.', 'textarea'),
  T('footer.note', 'layout', 'Chân trang: dòng ghi chú cuối', 'Thông tin tuyển sinh tổng hợp từ các thông báo của Nhà trường; khi có khác biệt, văn bản do Nhà trường ban hành là căn cứ cuối cùng.', 'textarea'),

  // ---- Trang chủ ----
  T('home.lookup.title', 'home', 'Khung tra cứu lịch hẹn: tiêu đề', 'Tra cứu lịch hẹn nộp hồ sơ'),
  T('home.lookup.text', 'home', 'Khung tra cứu lịch hẹn: mô tả', 'Nhập mã HS-XXXX-XXXX hoặc quét QR trên phiếu hẹn để xem ngày giờ, tình trạng hồ sơ, đổi giờ hoặc hủy lịch.', 'textarea'),
  T('home.hero.tag', 'home', 'Nhãn nhỏ trên tiêu đề', 'Năm học 2026–2027'),
  T('home.hero.title', 'home', 'Tiêu đề lớn', 'Thông tin tuyển sinh Trường Cao đẳng Công nghệ cao Hà Nội'),
  T('home.hero.lede', 'home', 'Lời giới thiệu', 'Tra cứu ngành học, học phí, hồ sơ và lịch xét tuyển. Có câu hỏi, bạn nhập vào ô dưới đây để được giải đáp theo thông báo tuyển sinh của Nhà trường.', 'textarea'),
  T('home.hero.placeholder', 'home', 'Gợi ý trong ô hỏi', 'Ví dụ: Học xong lớp 9 thì học hệ nào?'),
  T('home.hero.chips', 'home', 'Câu hỏi nhanh nhập tay (mỗi dòng một câu) – dùng khi chưa đủ dữ liệu hoặc để ghim', 'Học phí bao nhiêu?\nHồ sơ cần những giấy tờ gì?\nHệ 9+ là gì?\nTrường có ký túc xá không?', 'lines'),
  T('home.hero.facts', 'home', 'Dòng thông tin nổi bật (mỗi dòng một ý; số ngành, số khoa tự thêm)', 'Trường công lập trực thuộc UBND TP Hà Nội\nXét tuyển, không thi đầu vào', 'lines'),
  T('home.board.title', 'home', 'Bảng "Đang nhận hồ sơ": tiêu đề', 'Đang nhận hồ sơ'),
  T('home.news.title', 'home', 'Mục tin tức: tiêu đề', 'Tin tuyển sinh mới'),
  T('home.steps.title', 'home', 'Mục các bước: tiêu đề', 'Các bước nhập học'),
  T('home.paths', 'home', 'Thẻ lối tắt (mỗi dòng: Tiêu đề | Mô tả | Đường dẫn)', 'Chưa biết chọn ngành? | Trả lời 10 câu khảo sát ngắn, nhận ngành phù hợp kèm lý do. | /goi-y-nganh.html\nLộ trình học tập | Xem sơ đồ học từ lớp 9, lớp 12 lên Trung cấp, Cao đẳng, liên thông và đi làm. | /lo-trinh.html\nChuẩn bị hồ sơ | Danh mục giấy tờ theo từng đối tượng, đánh dấu và in ra mang theo. | /ho-so.html\nĐặt lịch nộp hồ sơ | Chọn ngày giờ đến trường, nhận mã hẹn, không phải xếp hàng chờ. | /dat-lich.html', 'cards'),
  T('home.faculties.title', 'home', 'Mục ngành theo khoa: tiêu đề', 'Ngành nghề theo khoa'),

  // ---- Ngành học ----
  ...head('nganh', 'Ngành học', 'Tra cứu các ngành tuyển sinh năm học 2026–2027 theo hệ đào tạo, khoa và chính sách hỗ trợ học phí.'),
  T('nganh.note', 'nganh', 'Ghi chú cuối bảng ngành', 'Mức hỗ trợ học phí từng ngành khác nhau giữa bảng ngành 03/2026 và 08/2026. Hệ thống hiển thị theo bảng mới nhất và cần Trung tâm Tuyển sinh xác nhận trước khi bạn quyết định.', 'textarea'),
  T('major.ask.title', 'nganh', 'Chi tiết ngành: khung "Bạn còn thắc mắc?"', 'Bạn còn thắc mắc?'),
  T('major.ask.text', 'nganh', 'Chi tiết ngành: mô tả khung hỏi thêm', 'Hỏi thêm về học phí, thời gian học, cơ hội việc làm của ngành này.', 'textarea'),
  T('major.sample_note', 'nganh', 'Chi tiết ngành: ghi chú khi mô tả còn là bản tham khảo', 'Mô tả và hướng nghề nghiệp mang tính tham khảo, đang được cán bộ tư vấn hoàn thiện.', 'textarea'),

  // ---- Tin tức ----
  ...head('tin-tuc', 'Tin tức tuyển sinh', 'Thông báo, sự kiện, học bổng và hướng nghiệp mới nhất từ Trung tâm Tuyển sinh.'),

  // ---- Lộ trình học tập ----
  ...head('lo-trinh', 'Lộ trình học tập', 'Chọn trình độ hiện tại và ngành em quan tâm – sơ đồ cây vẽ từ dưới lên: từ điểm xuất phát, qua các hệ đào tạo, liên thông, tới cơ hội việc làm.'),
  T('roadmap.university.title', 'lo-trinh', 'Nút trên cùng trước việc làm: tên', 'Liên thông Đại học'),
  T('roadmap.university.text', 'lo-trinh', 'Nút liên thông Đại học: mô tả', 'Tốt nghiệp Cao đẳng có thể học liên thông lên Đại học tại các trường liên kết (khoảng 1,5–2 năm).', 'textarea'),
  T('roadmap.career.title', 'lo-trinh', 'Nút trên cùng: tên', 'Đi làm / Khởi nghiệp'),
  T('roadmap.career.text', 'lo-trinh', 'Nút việc làm: mô tả khi chưa chọn ngành', 'Được Trung tâm Giải quyết việc làm giới thiệu việc làm tại doanh nghiệp đối tác sau tốt nghiệp.', 'textarea'),

  // ---- Gợi ý ngành ----
  ...head('goi-y-nganh', 'Gợi ý ngành học', 'Trả lời 2 tầng câu hỏi ngắn: tầng 1 định hướng nhóm ngành phù hợp, tầng 2 giúp em chốt ngành và hệ học. Câu hỏi thêm được trợ lý trả lời ngay từ dữ liệu tuyển sinh của Trường.'),

  // ---- Liên hệ ----
  T('contact.consult.title', 'lien-he', 'Khung tư vấn với cán bộ: tiêu đề', 'Tư vấn trực tiếp với cán bộ'),
  T('contact.consult.text', 'lien-he', 'Khung tư vấn với cán bộ: mô tả', 'Chọn hệ em quan tâm và cô/thầy em muốn được tư vấn. Cán bộ sẽ gọi/nhắn Zalo lại cho em theo số điện thoại để lại.', 'textarea'),
  T('contact.consult.button', 'lien-he', 'Nút mở khung chọn cán bộ', 'Liên hệ với cán bộ'),
  T('contact.consult.done', 'lien-he', 'Lời cảm ơn sau khi gửi yêu cầu', 'Đã gửi yêu cầu tư vấn. Cán bộ sẽ liên hệ lại với em trong giờ làm việc.', 'textarea'),
  T('contact.side.ask.title', 'lien-he', 'Thẻ bên: "Gửi câu hỏi cho cán bộ"', 'Gửi câu hỏi cho cán bộ'),
  T('contact.side.ask.text', 'lien-he', 'Thẻ bên: mô tả', 'Khung tư vấn trực tuyến hoạt động cả ngoài giờ hành chính. Câu hỏi cần trao đổi riêng sẽ được chuyển cho cán bộ tư vấn khi bạn để lại liên hệ.', 'textarea'),

  // ---- Các trang còn lại: tiêu đề + lời giới thiệu ----
  ...head('ho-so', 'Danh mục hồ sơ', 'Chọn đối tượng của bạn, đánh dấu giấy tờ đã có. Danh mục lấy từ thông báo tuyển sinh 2026–2027.'),
  ...head('lich-tuyen-sinh', 'Lịch tuyển sinh', 'Các mốc thời gian theo từng hệ. Trạng thái được tính theo ngày hôm nay.'),
  ...head('cam-nang', 'Hỏi đáp tuyển sinh', 'Câu trả lời đã được cán bộ tuyển sinh duyệt, kèm nguồn văn bản.'),
  ...head('huong-dan-dang-ky', 'Hướng dẫn đăng ký', 'Năm bước từ chọn hệ đào tạo đến hoàn tất nhập học.'),
  ...head('dat-lich', 'Đặt lịch nộp hồ sơ', 'Chuẩn bị hồ sơ ở nhà, chọn ngày giờ đến trường. Bạn nhận mã hẹn để xuất trình tại bàn tiếp nhận.'),
  ...head('hen', 'Tra cứu lịch hẹn', 'Nhập mã hẹn dạng HS-XXXX-XXXX hoặc quét mã QR trên phiếu hẹn để xem tình trạng hồ sơ, đổi giờ hoặc hủy lịch.'),
  ...head('nguon-du-lieu', 'Nguồn dữ liệu', 'Phần hỏi đáp và cẩm nang chỉ dùng các văn bản dưới đây. Nguồn đã cũ hoặc nguồn ngoài chỉ dùng để đối chiếu.'),
];

/** Khóa dành riêng (không hiện trong trình sửa chữ chung): bảng câu hỏi khảo sát gợi ý ngành (JSON). */
const SURVEY_KEY = 'recommend.survey';

const BY_KEY = new Map(SITE_CONTENT_DEFAULTS.map((d) => [d.key, d]));

module.exports = { SITE_CONTENT_DEFAULTS, PAGES, SURVEY_KEY, BY_KEY };
