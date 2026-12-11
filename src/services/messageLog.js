'use strict';
/**
 * Nhật ký tin đã gửi ra ngoài (Zalo ZNS, SMS): kênh, mục đích, SĐT, trạng thái, mã tin của nhà cung cấp, lỗi.
 * Dùng để đối soát chi phí Zalo/SMS và tra cứu "thí sinh nói không nhận được mã". KHÔNG lưu nội dung tin (có mã OTP).
 * Ghi nhật ký lỗi không bao giờ làm hỏng việc gửi.
 */
async function recordMessage(db, { channel, purpose, phone = null, templateId = null, status, providerMsgId = null, error = null }, logger = console) {
  try {
    await db.query(
      `INSERT INTO outbound_messages (channel, purpose, phone, template_id, status, provider_msg_id, error) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [channel, String(purpose || 'khác').slice(0, 60), phone, templateId ? String(templateId).slice(0, 40) : null, status,
        providerMsgId ? String(providerMsgId).slice(0, 100) : null, error ? String(error).slice(0, 300) : null],
    );
  } catch (err) { logger.warn('[messageLog] không ghi được nhật ký tin:', err.message); }
}

module.exports = { recordMessage };
