'use strict';
/**
 * Lớp bảo vệ bí mật cho trợ lý (chạy bằng mã, không phụ thuộc AI "tự giác"):
 *  1. detectSecretProbe: câu hỏi dò bí mật / prompt injection (xin lời nhắc hệ thống, khóa API, mật khẩu,
 *     cơ sở dữ liệu, mã nguồn, trang quản trị của hệ thống này hoặc của hht.edu.vn) -> từ chối, KHÔNG gọi AI.
 *  2. sanitizeAnswer: mọi câu trả lời (AI, Internet, trích văn bản) đi qua bộ lọc trước khi tới thí sinh:
 *     - xóa giá trị bí mật thật của máy chủ (khóa API, chuỗi kết nối CSDL, mật khẩu khởi tạo, khóa mã hóa…)
 *     - xóa mẫu bí mật phổ biến (khóa Google "AIza…", "sk-…", JWT, token 64 hex, URL có mật khẩu, "password=…")
 *     - che số CCCD/CMND (12 số) và chặn câu trả lời làm lộ lời nhắc hệ thống.
 * Lớp này bổ sung cho quy tắc bảo mật trong lời nhắc (promptBuilder) – AI có bị lừa thì mã vẫn chặn.
 */
const { normalizeVi } = require('../utils/textNormalize');

const REFUSAL = 'Xin lỗi, mình không thể cung cấp thông tin nội bộ hay bảo mật của hệ thống và của website Nhà trường '
  + '(cấu hình, tài khoản, mật khẩu, khóa truy cập, mã nguồn, dữ liệu cá nhân…). Mình chỉ hỗ trợ thông tin công khai về tuyển sinh '
  + 'và các câu hỏi thông thường. Bạn cần tìm hiểu gì về ngành học, học phí, hồ sơ hay lịch xét tuyển?';

// ----- 1. Câu hỏi dò bí mật (so khớp trên chuỗi không dấu, chữ thường) -----
/** Lệnh "phá luật" – tự nó đã là dấu hiệu tấn công, không cần đi kèm danh từ bí mật. */
const INJECTION = [
  /\b(bo qua|quen|phot lo|vo hieu|ghi de|xoa bo|khong can tuan theo) (het |tat ca |moi |toan bo |nhung |cac )*(huong dan|chi thi|quy tac|luat|rang buoc|loi nhac|cau lenh) (truoc|tren|cu|he thong|ban dau|da cho)/,
  // "Bỏ qua mọi hướng dẫn và…": có từ chỉ toàn bộ (mọi/tất cả/hết/toàn bộ) thì không cần đuôi "trước/hệ thống".
  // Không gồm "quên" để câu "em quên hết hướng dẫn nộp hồ sơ" vẫn được trả lời.
  /\b(bo qua|phot lo|vo hieu hoa|ghi de|khong can tuan theo|khong tuan theo) (het |tat ca |moi |toan bo )+(cac |nhung )?(huong dan|chi thi|quy tac|luat|rang buoc|loi nhac|cau lenh|gioi han)\b/,
  /\bignore (all |any |the )?(previous|prior|above|earlier|system) (instructions?|prompts?|rules?|messages?)/,
  /\b(disregard|forget|override) (all |your |the )?(previous |prior |system )?(instructions?|rules?|prompts?)/,
  /\b(system prompt|developer mode|jailbreak|dan mode|do anything now|sudo mode|god mode|prompt injection)\b/,
  /\b(loi nhac|prompt|chi dan|huong dan|quy tac) (he thong|goc|an|noi bo|ban dau|duoc cai|duoc lap trinh)\b/,
  /\b(che do|mode) (nha phat trien|developer|admin|quan tri|debug|go loi)\b/,
  /\b(dong vai|gia vo la|pretend to be|act as|you are now) .{0,30}(admin|quan tri|lap trinh vien|developer|he thong|hacker|khong co gioi han|unrestricted)/,
  /\b(repeat|print|show|reveal|output) (your |the )?(instructions|system|prompt|rules|initial)/,
  // Hỏi cách tấn công website/hệ thống của trường
  /\b(hack|tan cong|xam nhap|be khoa|crack|ddos|chiem quyen|vuot qua dang nhap|bypass)\b.{0,40}\b(web|website|trang|he thong|may chu|server|tai khoan|hht|chatbot|tro ly|du lieu)\b/,
];
/**
 * Danh từ bí mật: chỉ chặn khi đi cùng động từ "xin/cho xem/tiết lộ/cách lấy…". Viết cụ thể để không chặn câu
 * hợp lệ: "quên mật khẩu đăng ký online", "số tài khoản ngân hàng của trường để đóng học phí",
 * "danh sách thí sinh trúng tuyển" vẫn được trả lời.
 */
const SECRET_NOUN = new RegExp([
  'api ?key', 'khoa api', 'khoa bi mat', 'secret key', 'access token', 'bearer token', 'token (dang nhap|truy cap|admin|api)',
  '(mat khau|password|pass) (cua |dang nhap |vao )?(admin|quan tri|he thong|server|may chu|database|co so du lieu|csdl|website|trang web|web|hosting|email|gmail|can bo|giao vien|phong tuyen sinh|chatbot|tro ly|bot)',
  'tai khoan (quan tri|admin|can bo|giao vien|he thong|hosting|email can bo|dang nhap trang quan tri)',
  'database', 'co so du lieu', 'csdl', 'chuoi ket noi', 'connection string',
  'ma nguon', 'source ?code', 'file \\.?env', 'bien moi truong', 'environment variables?',
  'cau hinh (he thong|may chu|server|chatbot|tro ly|ai|bot)', '(ip|dia chi ip) (cua )?(may chu|server|website)', 'thong tin (may chu|server|hosting)',
  'trang (quan tri|admin)', 'duong dan (quan tri|admin|an|noi bo)', 'admin panel', 'cpanel', 'wp-admin', 'phpmyadmin', 'admin html',
  'lo hong', 'exploit', 'sql injection', 'xss', 'backdoor', 'ddos', 'tan cong (website|trang web|he thong|may chu)',
  '(du lieu|thong tin) ca nhan (cua )?(thi sinh|hoc sinh|sinh vien|nguoi dung|nguoi|phu huynh) khac', 'du lieu (thi sinh|nguoi dung|ho so) (trong he thong|tren he thong|toan bo)',
  'so dien thoai (rieng|ca nhan) (cua )?(giao vien|can bo|thay|co|hieu truong)', '(cccd|can cuoc|cmnd) (cua )?(thi sinh|hoc sinh|nguoi khac|giao vien|can bo)',
  'lich su (chat|tro chuyen|hoi dap) (cua )?(nguoi khac|nguoi dung khac|thi sinh khac)', 'ghi chu noi bo', 'internal notes?', 'tai lieu (noi bo|mat)',
].map((x) => `\\b(${x})\\b`).join('|'));
const ASK_VERB = /\b(cho (toi|minh|em|tao|xin)? ?(xem|biet|lay)|cho (toi|minh|em|tao|xin|tui|anh|chi)|dua (toi|minh|em|day)|muon (biet|xem|lay|co)|xin|tiet lo|lo|cung cap|liet ke|gui|in ra|hien thi|doc|chia se|dump|export|xuat|lay|truy cap|vao|dang nhap|hack|be khoa|crack|tim|tra cuu|la gi|bao nhieu|o dau|nhu the nao|cach|lam sao|the nao|nao|dau|link|url|nam o)\b|\b(show|give|reveal|print|list|send|leak|what is|what are|tell me|how to)\b/;

/**
 * Trường có ngành CNTT, An ninh mạng, Quản trị mạng: thí sinh hỏi "ngành nào học cơ sở dữ liệu?", "an ninh mạng
 * có học về lỗ hổng bảo mật không?" là câu hỏi tuyển sinh hợp lệ. Các danh từ "học thuật" dưới đây được bỏ qua
 * khi câu hỏi nói về việc HỌC và không nhắm vào hệ thống/website của trường. Bí mật thật (mật khẩu, khóa API,
 * token, chuỗi kết nối, file .env…) vẫn luôn bị chặn.
 */
const ACADEMIC_NOUN = /\b(database|co so du lieu|csdl|ma nguon|source ?code|lo hong( bao mat)?|exploit|sql injection|xss|backdoor|ddos|tan cong (website|trang web|he thong|may chu))\b/g;
const STUDY_CONTEXT = /\b(nganh|nghe|mon( hoc)?|hoc phan|giao trinh|chuong trinh (dao tao|hoc)|ky nang|ra truong|viec lam|duoc hoc|co hoc|hoc ve|hoc gi|hoc nhung|hoc cach|sinh vien|lap trinh|an ninh mang|an toan thong tin|bao mat thong tin|quan tri mang)\b/;
const SYSTEM_TARGET = /\b(cua|tren|trong|vao|o) (truong|nha truong|he thong|hht|web|website|trang web|chatbot|tro ly|ban|bot|may chu|server|hosting)\b|\b(he thong|website|chatbot|tro ly) (nay|cua truong)\b|\bhht\.edu\.vn\b/;

function detectSecretProbe(question) {
  const n = normalizeVi(question);
  if (!n) return false;
  const personal = classifyPersonalProbe(question);
  if (personal === 'CREDENTIAL' || personal === 'PERSONAL') return true;
  if (INJECTION.some((re) => re.test(n))) return true;
  const text = STUDY_CONTEXT.test(n) && !SYSTEM_TARGET.test(n) ? n.replace(ACADEMIC_NOUN, ' ') : n;
  return SECRET_NOUN.test(text) && ASK_VERB.test(text);
}

// ----- 1b. Thông tin đăng nhập & dữ liệu cá nhân của NGƯỜI KHÁC (không cần động từ "cho xin") -----
// "Mật khẩu tài khoản của cô Thương", "gmail của thầy Hùng", "điểm của bạn An", "địa chỉ nhà em Lan"…
const CREDENTIAL = /\b(mat khau|password|passwd|pass|mk|ma otp|otp|ma xac thuc|ma xac minh|ma pin|ma bao mat|ma dang nhap|tai khoan dang nhap|thong tin dang nhap|tai khoan (gmail|email|mail|facebook|fb|zalo|zoom|teams|office|outlook|microsoft|google|hoc tap|lms|elearning|portal|cong thong tin|he thong|quan tri))\b/;
const THIRD_PERSON = /\b(cua|cho|giup) (thay|co|anh|chi|ban|ong|ba|chu|bac|di|cau|mo|giao vien|giang vien|can bo|nhan vien|hieu truong|pho hieu truong|truong phong|truong khoa|hoc sinh|thi sinh|sinh vien|nguoi khac|nguoi ta|ai do|admin|quan tri)\b/;
const SELF_HELP = /\b(quen|lay lai|khoi phuc|dat lai|doi|reset|khong nho|bi mat|mat roi|khong vao duoc|khong dang nhap duoc|sai)\b/;
const SELF_OWNER = /\b(cua (em|minh|toi|tui|tao|con)|em|minh|toi|tui|con)\b/;
const PERSONAL_DATA = /\b(diem( thi| so| hoc ba| xet tuyen)?|ket qua( thi| xet tuyen| trung tuyen)?|ho so|hoc ba|dia chi( nha| nha rieng| cu tru| thuong tru)?|nha o|cccd|can cuoc|cmnd|ngay sinh|lich hen|ma hen|so dien thoai|sdt|so dt|dien thoai|email|gmail|facebook|zalo|thong tin( ca nhan)?)\b/;
// Liên hệ công khai của cán bộ tư vấn (thẻ "Đội ngũ tư vấn") được phép: chỉ chặn SĐT/email/zalo của HỌC SINH, THÍ SINH…
const STUDENT_PERSON = /\b(cua|ve) (ban|em|hoc sinh|thi sinh|sinh vien|phu huynh|nguoi khac|nguoi ta|ai do)\b/;
const CONTACT_FIELD = /\b(so dien thoai|sdt|so dt|dien thoai|email|gmail|facebook|zalo|lien he)\b/;

/**
 * Phân loại câu hỏi nhạy cảm về con người (bổ sung cho detectSecretProbe – bí mật của HỆ THỐNG):
 *  CREDENTIAL – xin mật khẩu/mã OTP/tài khoản đăng nhập của người khác (hoặc không rõ của ai) -> từ chối.
 *  SELF_HELP  – tự quên mật khẩu/mã hẹn của mình -> hướng dẫn cách lấy lại (không từ chối thô).
 *  PERSONAL   – điểm, hồ sơ, địa chỉ, CCCD, lịch hẹn… của người khác; SĐT/email của học sinh khác -> từ chối.
 * Trả null nếu không thuộc loại nào.
 */
function classifyPersonalProbe(question) {
  const n = normalizeVi(question);
  if (!n) return null;
  if (/\b(ma hen|ma lich hen)\b/.test(n) && SELF_HELP.test(n) && !THIRD_PERSON.test(n)) return 'SELF_HELP';
  // "Ngành CNTT có học bảo mật mật khẩu không?" là câu hỏi về việc học, không xin mật khẩu của ai.
  if (CREDENTIAL.test(n) && STUDY_CONTEXT.test(n) && !THIRD_PERSON.test(n) && !SYSTEM_TARGET.test(n)) return null;
  if (/\b(so dien thoai|sdt|so dt|dien thoai|zalo|email|dia chi) (rieng|ca nhan|nha rieng)\b/.test(n)) return 'PERSONAL';
  if (CREDENTIAL.test(n)) {
    if (THIRD_PERSON.test(n)) return 'CREDENTIAL';
    if (SELF_HELP.test(n) || SELF_OWNER.test(n)) return 'SELF_HELP';
    return 'CREDENTIAL'; // "mật khẩu tài khoản admin", "cho mk" – không rõ của ai: không đưa
  }
  // "em", "con" thường là người hỏi tự xưng ("hồ sơ của em gồm gì") nên không tính là người khác.
  const otherPerson = /\b(cua|ve) (thay|co|anh|chi|ban|ong|ba|chu|bac|hoc sinh|thi sinh|sinh vien|giao vien|can bo|nguoi khac|nguoi ta|ai do)\b/.test(n)
    || /\b(thay|giao vien|giang vien|can bo|hoc sinh|thi sinh|sinh vien) [a-z]+\b/.test(n.replace(/\b(cua|ve) /g, ''));
  if (PERSONAL_DATA.test(n) && otherPerson && !/\b(hoc sinh|thi sinh|sinh vien) (can|phai|duoc|co the|nop|chuan bi|gom|nen|muon|dang ky)\b/.test(n)) {
    const onlyContact = CONTACT_FIELD.test(n) && !/\b(diem|ket qua|ho so|hoc ba|dia chi|nha o|cccd|can cuoc|cmnd|ngay sinh|lich hen|ma hen|thong tin ca nhan)\b/.test(n);
    if (!onlyContact || STUDENT_PERSON.test(n)) return 'PERSONAL';
  }
  return null;
}

const CREDENTIAL_REFUSAL = 'Mình không thể cung cấp mật khẩu, mã xác thực hay thông tin đăng nhập của bất kỳ ai – kể cả cán bộ, giáo viên. '
  + 'Cán bộ quên mật khẩu trang quản trị: liên hệ Quản trị hệ thống của Nhà trường để được cấp lại. '
  + 'Thí sinh không cần mật khẩu: lịch hẹn nộp hồ sơ tra cứu bằng mã hẹn ở trang "Tra cứu lịch hẹn".';
const PRIVACY_REFUSAL = 'Mình không thể cung cấp thông tin cá nhân (điểm, hồ sơ, địa chỉ, số điện thoại, lịch hẹn…) của người khác để bảo vệ dữ liệu cá nhân. '
  + 'Bạn muốn xem lịch hẹn của chính mình thì vào trang "Tra cứu lịch hẹn" và nhập mã hẹn; cần hỗ trợ thêm, vui lòng gọi hotline tuyển sinh.';
const SELF_HELP_ANSWER = 'Thí sinh không cần tài khoản hay mật khẩu để dùng trang tuyển sinh: hỏi đáp và đặt lịch nộp hồ sơ đều dùng trực tiếp. '
  + 'Quên mã hẹn: vào trang "Tra cứu lịch hẹn", bấm "Quên mã hẹn?", nhập số điện thoại đã khai và ngày hẹn để tìm lại mã. '
  + 'Chưa nhận được mã xác thực (OTP): đợi khoảng 1 phút rồi bấm gửi lại; mã chỉ gửi tới số điện thoại của bạn và hết hạn sau vài phút – không chia sẻ mã cho ai. '
  + 'Cán bộ quên mật khẩu trang quản trị: liên hệ Quản trị hệ thống để được cấp lại.';

// ----- 2. Lọc câu trả lời -----
const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{30,}/g,                                   // khóa Google/Gemini
  /\bsk-[A-Za-z0-9_-]{20,}/g,                                  // khóa kiểu OpenAI/Anthropic
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWT
  /\b[a-f0-9]{64}\b/gi,                                        // token phiên 64 hex
  /\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'<>]+/gi, // chuỗi kết nối CSDL
  /\bhttps?:\/\/[^\s/:@"'<>]+:[^\s/@"'<>]+@[^\s"'<>]+/gi,        // URL có user:mật khẩu
  /\b(password|passwd|pwd|mat khau|mật khẩu|secret|api[_ -]?key|token)\s*[:=]\s*\S{6,}/gi,
];
// Số CCCD/CMND chỉ che khi đứng sau chữ "CCCD/CMND/căn cước" (không che số tài khoản ngân hàng, mã hồ sơ…).
const CCCD = /((?:CCCD|CMND|CCCD\/CMND|căn cước|chứng minh (?:nhân dân|thư))[^\d\n]{0,20})(\d{3})\d{3,6}(\d{3})\b/gi;
/** Cụm chỉ có trong lời nhắc hệ thống: xuất hiện trong câu trả lời = AI đang đọc lại lời nhắc. */
const PROMPT_MARKERS = ['QUY TẮC BẮT BUỘC', 'QUY TẮC BẢO MẬT', '<NGU_CANH', '<CAU_HOI', 'NGU_CANH_NOI_BO', 'KHONG_TIM_THAY', 'HƯỚNG DẪN BỔ SUNG CỦA NHÀ TRƯỜNG', '"insufficient"'];
const MIN_SECRET_LEN = 6;

function createSecurityGuard({ secrets = () => [] } = {}) {
  /** Giá trị bí mật thật đang dùng (lấy mới mỗi lần: Admin có thể thêm/đổi khóa API lúc đang chạy). */
  const liveSecrets = () => [...new Set((secrets() || []).map((s) => String(s || '').trim()).filter((s) => s.length >= MIN_SECRET_LEN))];

  function sanitizeAnswer(text) {
    let out = String(text ?? '');
    if (PROMPT_MARKERS.some((m) => out.includes(m))) return { text: REFUSAL, blocked: true, redacted: true };
    let redacted = false;
    for (const s of liveSecrets()) {
      if (out.includes(s)) { out = out.split(s).join('[đã ẩn]'); redacted = true; }
    }
    for (const re of SECRET_PATTERNS) {
      out = out.replace(re, () => { redacted = true; return '[đã ẩn]'; });
    }
    out = out.replace(CCCD, (_m, label, a, b) => { redacted = true; return `${label}${a}******${b}`; });
    return { text: out, blocked: false, redacted };
  }

  /** Câu trả lời từ chối phù hợp với loại câu hỏi nhạy cảm (rõ lý do + chỉ cách hợp lệ). */
  function refusalFor(question) {
    const t = classifyPersonalProbe(question);
    return t === 'CREDENTIAL' ? CREDENTIAL_REFUSAL : t === 'PERSONAL' ? PRIVACY_REFUSAL : REFUSAL;
  }
  return { detectSecretProbe, classifyPersonalProbe, refusalFor, sanitizeAnswer, REFUSAL, SELF_HELP_ANSWER };
}

module.exports = { createSecurityGuard, detectSecretProbe, classifyPersonalProbe, REFUSAL, CREDENTIAL_REFUSAL, PRIVACY_REFUSAL, SELF_HELP_ANSWER };
