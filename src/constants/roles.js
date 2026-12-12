'use strict';
/**
 * Vai trò cán bộ.
 *  - SUPER_ADMIN       Quản trị hệ thống: TOÀN QUYỀN (có mặt trong mọi nhóm quyền), cài đặt AI, tài khoản.
 *  - LEADER            Lãnh đạo: xem, duyệt FAQ, công bố tài liệu.
 *  - ADMISSION_OFFICE  Phòng Tuyển sinh: thông tin tuyển sinh của mọi ngành (hệ, chỉ tiêu CS1/2/3, thời gian học,
 *                      học phí, phương thức), hồ sơ, đợt nhận hồ sơ, hướng dẫn, liên hệ, hỏi đáp.
 *  - FACULTY           Cán bộ Khoa: như Phòng Tuyển sinh nhưng chỉ trong KHOA MÌNH (staff.faculty): sửa/thêm ngành
 *                      và bảng thông tin tuyển sinh theo hệ; thêm/sửa mục hồ sơ, đợt, liên hệ gắn với ngành của khoa.
 *  - ADVISOR           Cán bộ tư vấn: trả lời câu hỏi chuyển cán bộ, lịch hẹn, soạn FAQ.
 * Danh mục giấy tờ cần chuẩn bị (DOC_CHECKLIST) chỉ Phòng Tuyển sinh và Quản trị hệ thống được sửa: danh mục này
 * quyết định thí sinh có được đặt lịch hay không, nên các vai trò khác chỉ xem.
 */
const ROLES = Object.freeze({
  SUPER_ADMIN: 'SUPER_ADMIN', LEADER: 'LEADER', ADMISSION_OFFICE: 'ADMISSION_OFFICE', FACULTY: 'FACULTY', ADVISOR: 'ADVISOR',
});

const ROLE_LABEL_VI = Object.freeze({
  SUPER_ADMIN: 'Quản trị hệ thống', LEADER: 'Lãnh đạo', ADMISSION_OFFICE: 'Phòng Tuyển sinh', FACULTY: 'Cán bộ Khoa', ADVISOR: 'Cán bộ tư vấn',
});

/** Vai trò -> nhóm quyền (route chỉ khai báo nhóm, thêm vai trò chỉ sửa ở đây + CHECK trong schema). */
const PERMISSION_GROUPS = Object.freeze({
  KB_VIEW: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'], // xem kho tri thức
  KB_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'ADVISOR'],                     // upload tài liệu
  KB_PUBLISH: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE'],                     // công bố tài liệu vào kho trả lời
  FAQ_EDIT: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'], // soạn FAQ (DRAFT)
  FAQ_APPROVE: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE'],
  MAJOR_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'],       // FACULTY bị giới hạn trong khoa mình
  ADMISSION_INFO: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'],     // hồ sơ, đợt, hướng dẫn, liên hệ, giải thích hệ (FACULTY: mục của ngành thuộc khoa mình)
  DOC_CHECKLIST_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                     // thêm/sửa/xóa danh mục giấy tờ cần chuẩn bị (trang Hồ sơ + bước 1 đặt lịch)
  CONTACT_CONFIG: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                           // hotline, email, địa chỉ nộp hồ sơ…
  CONTACT_CARD_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                      // thẻ cán bộ tư vấn (ảnh, số) trên trang Liên hệ: thêm/sửa/ẩn/xóa, gắn tài khoản
  CONTACT_CARD_SELF: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'], // tự sửa thẻ liên hệ của mình (khi được gắn)
  HANDOFF: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'ADVISOR'],
  ANALYTICS: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'ADVISOR'],
  APPOINTMENT_MANAGE: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'ADVISOR'],
  IMPORT_DATA: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                                    // Nhập liệu AI: tải Excel/dán bảng/gõ yêu cầu -> duyệt -> nạp
  REGISTRATION_MANAGE: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'ADVISOR'],                // đăng ký xét tuyển trực tuyến: xem, gọi xác nhận, xuất Excel
  APPOINTMENT_CONFIG: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                       // giới hạn hồ sơ/ngày, báo vàng, khung giờ, OTP
  LEVEL_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                             // thêm/sửa/xóa hệ tuyển sinh
  MAJOR_DELETE: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'FACULTY'],                  // xóa ngành (FACULTY: ngành của khoa mình)
  FEE_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'FACULTY'],                    // kinh phí nhập học (FACULTY: ngành của khoa mình)
  RECOMMEND_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                         // câu hỏi gợi ý ngành, ưu tiên ngành
  AUDIT_VIEW: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'], // nhật ký thao tác tuyển sinh (xem phạm vi trong route)
  NEWS_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                             // đăng/sửa/ẩn/ghim tin tức tuyển sinh
  SITE_CONTENT: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                            // chữ trên các trang công khai, câu hỏi khảo sát gợi ý ngành
  MEDIA_UPLOAD: ['SUPER_ADMIN', 'ADMISSION_OFFICE', 'FACULTY', 'ADVISOR'],      // tải ảnh (ảnh ngành, ảnh tin tức)
  CONSULT_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                          // phân công tư vấn: hệ tư vấn, số người tối đa, san sẻ tải
  LEADER_REPORT: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE'],                 // báo cáo lãnh đạo (so sánh kỳ, phễu, chỉ tiêu, hiệu suất tư vấn)
  REVISION_RESTORE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                        // khôi phục bản cũ (ngành, hệ, hồ sơ, kinh phí, hỏi đáp, tin tức…)
  BACKUP: ['SUPER_ADMIN'],                                                      // tải bản sao lưu toàn bộ dữ liệu, gửi thử sao lưu qua Telegram
  PROSPECT_MANAGE: ['SUPER_ADMIN', 'LEADER', 'ADMISSION_OFFICE', 'ADVISOR'],      // thí sinh tiềm năng: giai đoạn, ghi chú, xuất Excel
  CAMPAIGN_SEND: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                           // gửi Zalo hàng loạt cho thí sinh đã đồng ý
  EVENT_MANAGE: ['SUPER_ADMIN', 'ADMISSION_OFFICE'],                            // Ngày hội tư vấn / tham quan Trường
  CONFIG: ['SUPER_ADMIN'],
  STAFF_MANAGEMENT: ['SUPER_ADMIN'],
});

// Quản trị hệ thống luôn có mọi quyền, kể cả nhóm quyền thêm sau này.
for (const roles of Object.values(PERMISSION_GROUPS)) if (!roles.includes('SUPER_ADMIN')) throw new Error('SUPER_ADMIN phải có mọi nhóm quyền');

/** Danh sách nhóm quyền của một vai trò (trả cho giao diện quản trị để ẩn/hiện chức năng). */
const permissionsOf = (role) => Object.keys(PERMISSION_GROUPS).filter((g) => PERMISSION_GROUPS[g].includes(role));

/** Vai trò bị giới hạn theo khoa: chỉ thao tác trên ngành có majors.faculty = staff.faculty. */
const FACULTY_SCOPED_ROLES = Object.freeze(['FACULTY']);

module.exports = { ROLES, ROLE_LABEL_VI, PERMISSION_GROUPS, permissionsOf, FACULTY_SCOPED_ROLES };
