'use strict';
/**
 * Bảng hỏi khảo sát gợi ý ngành 2 tầng (theo mẫu của Phòng Tuyển sinh):
 *  Tầng 1 – định hướng ngành: tốt nghiệp lớp 9/12, môn học tốt, lĩnh vực quan tâm, kiểu công việc thích, yếu tố quan trọng nhất.
 *  Tầng 2 – tư vấn chốt ngành: trình độ (thời gian đào tạo), hình thức đào tạo, muốn được tuyển dụng ngay,
 *           thu nhập khởi điểm mong muốn, nội dung muốn thầy/cô tư vấn thêm.
 *
 * Phòng Tuyển sinh sửa được câu hỏi, gợi ý, nhãn lựa chọn, ẩn/hiện lựa chọn (Quản trị › Gợi ý ngành › Câu hỏi khảo sát).
 * `value` của lựa chọn là mã dùng để chấm điểm nên cố định – riêng câu "consultTopics" thêm/bớt lựa chọn tùy ý.
 * Lựa chọn của câu "interests" (lĩnh vực) và "level" (hệ) lấy tự động từ danh sách khoa và danh mục hệ tuyển sinh.
 */
const o = (value, label) => ({ value, label, active: true });

const SURVEY_DEFAULT = Object.freeze({
  tier1: {
    title: 'Tầng 1 – Định hướng ngành học',
    intro: 'Em trả lời 5 câu ngắn để hệ thống tìm nhóm ngành phù hợp.',
    questions: [
      { id: 'education', type: 'single', required: true, text: 'Em đã tốt nghiệp lớp 9 hay lớp 12?', hint: '', options: [
        o('THCS', 'Đã/sắp tốt nghiệp lớp 9 (THCS)'), o('THPT', 'Đã/sắp tốt nghiệp lớp 12 (THPT)'), o('HIGHER', 'Đã có bằng Trung cấp, Cao đẳng hoặc Đại học')] },
      { id: 'subjects', type: 'multi', text: 'Em học tốt những môn học nào? (Những môn nào là thế mạnh của em?)', hint: 'Chọn một hoặc nhiều môn.', options: [
        o('TOAN', 'Toán'), o('VAT_LY', 'Vật lý / Công nghệ'), o('HOA_SINH', 'Hóa – Sinh'), o('NGU_VAN', 'Ngữ văn'),
        o('NGOAI_NGU', 'Ngoại ngữ'), o('TIN_HOC', 'Tin học'), o('MY_THUAT', 'Mỹ thuật')] },
      { id: 'interests', type: 'multi', dynamic: 'faculties', text: 'Em đang quan tâm đến lĩnh vực / ngành nghề nào?', hint: 'Chọn một hoặc nhiều lĩnh vực.', options: [] },
      { id: 'workStyles', type: 'multi', text: 'Em thích làm những công việc như thế nào?', hint: 'Chọn một hoặc nhiều.', options: [
        o('WORKSHOP', 'Làm ở xưởng, nhà máy, với máy móc thiết bị'), o('OFFICE', 'Làm văn phòng, với máy tính'),
        o('PEOPLE', 'Gặp gỡ, phục vụ, chăm sóc con người'), o('OUTDOOR', 'Ngoài trời, trang trại, môi trường'),
        o('CREATIVE', 'Sáng tạo, thiết kế, làm đẹp')] },
      { id: 'priority', type: 'single', text: 'Yếu tố nào quan trọng nhất khi em lựa chọn ngành học?', hint: '', options: [
        o('JOB', 'Dễ xin việc, có việc làm ngay'), o('INCOME', 'Thu nhập cao'), o('SUPPORT', 'Được hỗ trợ học phí'),
        o('SHORT', 'Thời gian học ngắn'), o('PASSION', 'Đúng sở thích, đam mê của em')] },
    ],
  },
  tier2: {
    title: 'Tầng 2 – Tư vấn chốt ngành',
    intro: 'Thêm 5 câu để chọn ngành và hệ học phù hợp nhất với em.',
    questions: [
      { id: 'level', type: 'single', dynamic: 'levels', text: 'Em mong muốn được học ở trình độ nào? (Thời gian đào tạo như thế nào?)', hint: 'Chỉ hiện các hệ phù hợp với trình độ hiện tại của em.', options: [] },
      { id: 'trainingForm', type: 'single', text: 'Em quan tâm đến hình thức đào tạo nào?', hint: '', options: [
        o('FULLTIME', 'Chính quy, học tập trung tại trường'), o('WORK_STUDY', 'Vừa học vừa làm'),
        o('SHORT_COURSE', 'Học ngắn hạn, lấy chứng chỉ nghề'), o('ANY', 'Chưa rõ, cần tư vấn')] },
      { id: 'placement', type: 'single', text: 'Em có mong muốn được doanh nghiệp tuyển dụng ngay sau khi tốt nghiệp không?', hint: '', options: [
        o('YES', 'Có, em muốn đi làm ngay'), o('NO', 'Không, em muốn học tiếp lên cao'), o('UNSURE', 'Chưa nghĩ tới')] },
      { id: 'income', type: 'single', text: 'Em mong muốn mức thu nhập khởi điểm sau khi tốt nghiệp là bao nhiêu?', hint: '', options: [
        o('LT5', 'Dưới 5 triệu đồng/tháng'), o('5_7', 'Từ 5 đến 7 triệu đồng/tháng'), o('7_10', 'Từ 7 đến 10 triệu đồng/tháng'), o('GT10', 'Trên 10 triệu đồng/tháng')] },
      { id: 'consultTopics', type: 'multi', allowText: true, text: 'Em muốn được thầy/cô tư vấn thêm nội dung nào?', hint: 'Câu hỏi của em được trợ lý trả lời ngay từ dữ liệu tuyển sinh của Trường; cần trao đổi riêng thì để lại số điện thoại cho cán bộ.', options: [
        o('FEE', 'Học phí và các khoản phải nộp'), o('SUPPORT', 'Chính sách hỗ trợ, miễn giảm học phí'), o('SCHOLAR', 'Học bổng'),
        o('DORM', 'Ký túc xá, chỗ ở'), o('JOB', 'Việc làm sau tốt nghiệp'), o('DOCS', 'Hồ sơ và thủ tục nhập học'), o('ROADMAP', 'Lộ trình học liên thông')] },
    ],
  },
});

/** Ngưỡng thu nhập (đồng/tháng) ứng với lựa chọn câu "income". */
const INCOME_FLOOR = Object.freeze({ LT5: 0, '5_7': 5_000_000, '7_10': 7_000_000, GT10: 10_000_000 });
/** Câu hỏi soạn sẵn gửi trợ lý cho từng nội dung tư vấn ({major} = tên ngành). */
const TOPIC_QUESTIONS = Object.freeze({
  FEE: 'Học phí ngành {major} bao nhiêu và khi nhập học phải nộp những khoản gì?',
  SUPPORT: 'Ngành {major} được hỗ trợ, miễn giảm học phí như thế nào?',
  SCHOLAR: 'Trường có học bổng gì cho thí sinh học ngành {major}?',
  DORM: 'Trường có ký túc xá không, chi phí bao nhiêu?',
  JOB: 'Học xong ngành {major} ra trường làm gì, có được giới thiệu việc làm không?',
  DOCS: 'Hồ sơ nhập học ngành {major} cần những giấy tờ gì?',
  ROADMAP: 'Học ngành {major} có học liên thông lên Cao đẳng, Đại học được không?',
});
const TRAINING_FORMS = Object.freeze({ FULLTIME: 'Chính quy tập trung', WORK_STUDY: 'Vừa học vừa làm', SHORT_COURSE: 'Ngắn hạn, chứng chỉ nghề' });

module.exports = { SURVEY_DEFAULT, INCOME_FLOOR, TOPIC_QUESTIONS, TRAINING_FORMS };
