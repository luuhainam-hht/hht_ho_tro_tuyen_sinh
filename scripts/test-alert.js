#!/usr/bin/env node
'use strict';
/** Gửi 1 tin thử qua các kênh cảnh báo trong .env (ALERT_*) để kiểm tra cấu hình. Cách dùng: node scripts/test-alert.js */
require('dotenv').config({ quiet: true });

(async () => {
  const text = `✅ Thử cảnh báo HHT Tuyển sinh (${new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}): bot đã kết nối, khi trang có sự cố bạn sẽ nhận tin tại đây.`;
  let any = false;
  const { ALERT_TELEGRAM_BOT_TOKEN: tok, ALERT_TELEGRAM_CHAT_ID: chat, ALERT_WEBHOOK_URL: hook } = process.env;
  if (tok && chat) {
    any = true;
    const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text }) });
    const j = await r.json().catch(() => ({}));
    console.log(j.ok ? 'Telegram: ĐÃ GỬI' : `Telegram: LỖI – ${j.description || r.status}${/chat not found|blocked|initiate/i.test(j.description || '') ? ' (hãy mở bot và bấm Start trước)' : ''}`);
  }
  if (hook) {
    any = true;
    const r = await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }) });
    console.log(r.ok ? 'Webhook: ĐÃ GỬI' : `Webhook: LỖI – mã ${r.status}`);
  }
  if (!any) console.log('Chưa cấu hình ALERT_TELEGRAM_BOT_TOKEN + ALERT_TELEGRAM_CHAT_ID hoặc ALERT_WEBHOOK_URL trong .env');
})().catch((e) => console.error('Lỗi:', e.message));
