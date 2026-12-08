'use strict';
/**
 * Bot Telegram của hệ thống (dùng chung token với kênh cảnh báo ALERT_TELEGRAM_BOT_TOKEN):
 *   - gửi mã xác nhận đăng nhập + nút "✅ Đúng là tôi" / "🚫 Không phải tôi" vào Telegram riêng của từng cán bộ;
 *   - nhận lệnh "/start <mã liên kết>" để gắn Telegram với tài khoản cán bộ;
 *   - nhận bấm nút (callback) để duyệt / chặn đăng nhập.
 *
 * Nhận tin bằng long polling (getUpdates) – không cần mở cổng hay cấu hình webhook. Một token chỉ cho MỘT nơi
 * nhận tin cùng lúc: mặc định chỉ bật ở production (Render); máy cá nhân muốn thử thì đặt TELEGRAM_POLLING=true
 * (và tạm tắt bản trên Render, nếu không Telegram trả lỗi 409 và hai nơi tranh nhau).
 */
const API = 'https://api.telegram.org';

function createTelegramBot({ env, logger = console, fetchImpl = globalThis.fetch }) {
  const token = env.ALERT_TELEGRAM_BOT_TOKEN || '';
  const enabled = Boolean(token);
  let username = null;
  let offset = 0;
  let running = false;
  let handlers = { onStart: null, onCallback: null, onCommand: null };
  let conflictLogged = false;

  async function call(method, body = {}, { timeoutMs = 10_000 } = {}) {
    if (!enabled) throw new Error('Chưa cấu hình bot Telegram (ALERT_TELEGRAM_BOT_TOKEN)');
    const r = await fetchImpl(`${API}/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    let j = {};
    try { j = await r.json(); } catch { /* không phải JSON */ }
    if (!r.ok || !j.ok) {
      const err = new Error(`Telegram ${method}: ${j.description || r.status}`);
      err.status = r.status;
      throw err;
    }
    return j.result;
  }

  /** Tên bot (để tạo đường dẫn t.me/<bot>?start=…); lấy một lần rồi nhớ. */
  async function botUsername() {
    if (username) return username;
    if (env.TELEGRAM_BOT_USERNAME) { username = env.TELEGRAM_BOT_USERNAME.replace(/^@/, ''); return username; }
    username = (await call('getMe')).username;
    return username;
  }

  const sendMessage = (chatId, text, extra = {}) => call('sendMessage', { chat_id: chatId, text, disable_web_page_preview: true, ...extra });
  const editMessage = (chatId, messageId, text) => call('editMessageText', { chat_id: chatId, message_id: messageId, text }).catch(() => null);
  const answerCallback = (id, text) => call('answerCallbackQuery', { callback_query_id: id, text: text?.slice(0, 190) }).catch(() => null);

  /** Xử lý một update; tách riêng để kiểm thử không cần mạng. */
  async function handleUpdate(u) {
    try {
      // Bot vừa được thêm vào nhóm / kênh -> báo chat id để điền ALERT_TELEGRAM_CHAT_ID
      const added = u.my_chat_member;
      if (added && ['member', 'administrator'].includes(added.new_chat_member?.status) && added.chat?.type !== 'private') {
        await sendMessage(added.chat.id, chatIdText(added.chat)).catch(() => null);
        return;
      }
      // Gõ /chatid (hoặc /id) trong nhóm hay chat riêng -> trả lời chat id
      if (u.message?.text && /^\/(chatid|id)(@\w+)?\s*$/i.test(u.message.text.trim())) {
        await sendMessage(u.message.chat.id, chatIdText(u.message.chat));
        return;
      }
      // Lệnh điều hành (/tinhtrang, /thongke, /cho, /phien, /dangxuat, /lenh): quyền do onCommand quyết định
      const cm = u.message?.text && /^\/([a-z_]{2,20})(?:@(\w+))?(?:\s+(.*))?$/is.exec(u.message.text.trim());
      if (cm && cm[1].toLowerCase() !== 'start' && handlers.onCommand) {
        const mine = await botUsername().catch(() => null);
        if (cm[2] && mine && cm[2].toLowerCase() !== mine.toLowerCase()) return; // lệnh gửi cho bot khác trong nhóm
        const reply = await handlers.onCommand({
          cmd: cm[1].toLowerCase(), args: (cm[3] || '').trim(), chatId: u.message.chat.id, chatType: u.message.chat.type, fromId: u.message.from?.id,
        });
        if (reply) await sendMessage(u.message.chat.id, reply);
        return;
      }
      if (u.message?.text && u.message.chat?.type === 'private') {
        const m = /^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{6,64}))?\s*$/.exec(u.message.text.trim());
        if (m && handlers.onStart) {
          const reply = await handlers.onStart({ code: m[1] || null, chatId: u.message.chat.id, from: u.message.from || {} });
          if (reply) await sendMessage(u.message.chat.id, reply);
        }
      } else if (u.callback_query && handlers.onCallback) {
        const q = u.callback_query;
        const res = await handlers.onCallback({ data: q.data || '', fromId: q.from?.id, chatId: q.message?.chat?.id, messageId: q.message?.message_id });
        await answerCallback(q.id, res?.toast || '');
        if (res?.edit && q.message) await editMessage(q.message.chat.id, q.message.message_id, res.edit);
      }
    } catch (err) {
      logger.warn?.('[telegram] xử lý tin lỗi:', err.message);
    }
  }

  async function loop() {
    while (running) {
      try {
        const updates = await call('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query', 'my_chat_member'] }, { timeoutMs: 35_000 });
        conflictLogged = false;
        for (const u of updates) {
          offset = u.update_id + 1;
          await handleUpdate(u);
        }
      } catch (err) {
        if (!running) break;
        if (err.status === 409) {
          if (!conflictLogged) logger.warn('[telegram] một nơi khác đang nhận tin của bot (409). Chỉ để MỘT máy chủ chạy với TELEGRAM_POLLING; thử lại sau 30 giây.');
          conflictLogged = true;
          await sleep(30_000);
        } else {
          await sleep(err.status === 401 ? 300_000 : 5_000);
        }
      }
    }
  }

  function start(h) {
    handlers = { ...handlers, ...h };
    const wanted = env.TELEGRAM_POLLING === 'true' || (env.TELEGRAM_POLLING !== 'false' && env.NODE_ENV === 'production');
    if (!enabled || !wanted || running) return false;
    running = true;
    // Menu lệnh hiện khi gõ "/" trong Telegram (không bắt buộc; lỗi thì bỏ qua)
    call('setMyCommands', { commands: [
      { command: 'tinhtrang', description: 'Tình trạng hệ thống' }, { command: 'thongke', description: 'Số liệu hôm nay' },
      { command: 'cho', description: 'Câu hỏi đang chờ cán bộ' }, { command: 'phien', description: 'Phiên đăng nhập của tôi' },
      { command: 'dangxuat', description: 'Đăng xuất mọi nơi (khẩn cấp)' }, { command: 'chatid', description: 'Xem chat id' },
      { command: 'lenh', description: 'Danh sách lệnh' },
    ] }).catch(() => null);
    loop();
    logger.info?.('[telegram] đang nhận tin của bot (liên kết tài khoản, xác nhận đăng nhập)');
    return true;
  }
  const stop = () => { running = false; };

  return { enabled, call, botUsername, sendMessage, editMessage, start, stop, handleUpdate, setHandlers: (h) => { handlers = { ...handlers, ...h }; } };
}

function chatIdText(chat) {
  const name = chat.title || chat.username || 'cuộc trò chuyện này';
  return `🆔 Chat ID của ${name}: ${chat.id}\n\nMuốn nhận thông báo hệ thống HHT Tuyển sinh ở đây: đặt ALERT_TELEGRAM_CHAT_ID=${chat.id} trong .env và Environment trên Render, rồi khởi động lại.`;
}

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

module.exports = { createTelegramBot };
