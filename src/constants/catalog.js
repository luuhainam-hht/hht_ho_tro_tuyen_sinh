'use strict';
/** Danh mục dùng chung frontend/backend (trả qua /api/meta). */

/**
 * Hệ tuyển sinh: Phòng Tuyển sinh thêm/sửa/xóa trên trang quản trị (bảng admission_levels).
 * Đây là bản trong RAM, nạp từ CSDL lúc khởi động và mỗi lần đổi (levelService.refresh) – các mô-đun giữ
 * tham chiếu tới LEVELS/LEVEL_LIST vẫn thấy dữ liệu mới vì đối tượng được sửa tại chỗ, không gán lại.
 * Giá trị dưới đây là 4 hệ mặc định (dùng khi chưa nạp CSDL, ví dụ trong unit test).
 */
const DEFAULT_LEVELS = [
  { code: 'HE_9_PLUS', abbr: 'Hệ 9+', shortName: 'Hệ 9+', name: 'Hệ 9+ (THPT – Cao đẳng)', educationLevels: ['THCS'], orderNo: 1, isActive: true },
  { code: 'SO_CAP', abbr: 'SC', shortName: 'Sơ cấp', name: 'Sơ cấp – ngắn hạn', educationLevels: ['THCS', 'THPT', 'HIGHER'], orderNo: 2, isActive: true },
  { code: 'TRUNG_CAP', abbr: 'TC', shortName: 'Trung cấp', name: 'Trung cấp', educationLevels: ['THCS', 'THPT'], orderNo: 3, isActive: true },
  { code: 'CAO_DANG', abbr: 'CĐ', shortName: 'Cao đẳng', name: 'Cao đẳng / CĐ liên thông', educationLevels: ['THPT', 'HIGHER'], orderNo: 4, isActive: true },
];
const LEVELS = {};          // code -> tên đầy đủ (giữ tương thích mã cũ)
const LEVEL_LIST = [];      // [{code, abbr, shortName, name, description, educationLevels, orderNo, isActive}] theo thứ tự hiển thị
const LEVEL_SHORT = {};     // code -> tên ngắn ("Trung cấp")

/** Thay danh sách hệ (sửa tại chỗ). */
function setLevels(list) {
  const sorted = [...list].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0) || a.code.localeCompare(b.code));
  for (const k of Object.keys(LEVELS)) delete LEVELS[k];
  for (const k of Object.keys(LEVEL_SHORT)) delete LEVEL_SHORT[k];
  LEVEL_LIST.splice(0, LEVEL_LIST.length, ...sorted);
  for (const l of sorted) { LEVELS[l.code] = l.name; LEVEL_SHORT[l.code] = l.shortName || l.name; }
}
setLevels(DEFAULT_LEVELS);
const levelAbbr = (code) => LEVEL_LIST.find((l) => l.code === code)?.abbr || code;

const AUDIENCES = Object.freeze({
  CHINH_QUY: 'Cao đẳng, Trung cấp chính quy',
  HE_9_PLUS: 'Hệ 9+ (tốt nghiệp THCS)',
  BO_DOI: 'Bộ đội, Công an xuất ngũ',
  LIEN_THONG: 'Cao đẳng liên thông (đã có bằng Trung cấp/Cao đẳng)',
  TRUNG_HOC_NGHE: 'Trung học nghề (tốt nghiệp THCS)',
});

const TOPICS = Object.freeze({
  GIOI_THIEU: 'Giới thiệu trường',
  TUYEN_SINH: 'Tuyển sinh chung',
  NGANH: 'Ngành nghề',
  HOC_PHI: 'Học phí & hỗ trợ',
  HO_SO: 'Hồ sơ & thủ tục',
  LICH: 'Thời gian tuyển sinh',
  HE_9_PLUS: 'Hệ 9+',
  LIEN_THONG: 'Liên thông',
  DOI_TUONG_DAC_BIET: 'Đối tượng đặc biệt',
  DAT_HANG_DN: 'Hệ đặt hàng doanh nghiệp',
  NGAN_HAN_KHAC: 'Ngắn hạn, du học, khác',
  KTX: 'Ký túc xá',
  VIEC_LAM: 'Việc làm',
  LIEN_HE: 'Liên hệ',
  KHAC: 'Khác',
});

const COPY_TYPES = Object.freeze({
  ORIGINAL: 'Bản chính', COPY: 'Bản sao', CERTIFIED_COPY: 'Bản sao công chứng',
  ORIGINAL_AND_COPY: 'Bản chính + bản sao công chứng', FORM: 'Theo mẫu', PHOTO: 'Ảnh',
});

module.exports = { LEVELS, LEVEL_LIST, LEVEL_SHORT, DEFAULT_LEVELS, setLevels, levelAbbr, AUDIENCES, TOPICS, COPY_TYPES };
