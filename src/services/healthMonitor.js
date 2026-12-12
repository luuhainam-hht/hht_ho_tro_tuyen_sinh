'use strict';
/**
 * Giám sát sức khỏe hệ thống khi chạy thật (mùa tuyển sinh):
 *   - check(): CSDL (độ trễ), AI (tỉ lệ lỗi 15 phút gần nhất, hết hạn mức/khóa), hàng đợi việc nền (lỗi 24h, kẹt).
 *     Dùng cho /api/health/deep và trang giám sát ngoài (UptimeRobot…).
 *   - alertTick(): chạy trong scheduler (mỗi phút, tự giãn 5 phút/lần). Khi trạng thái chuyển sang xấu, hoặc vẫn xấu
 *     sau ALERT_REPEAT_MINUTES, gửi cảnh báo qua webhook (Google Chat / Discord / Slack) và/hoặc Telegram;
 *     khi hồi phục gửi tin "đã ổn định". Không cấu hình kênh nào thì chỉ ghi log.
 * Tự giám sát không phát hiện được lúc máy chủ tắt hẳn -> cần thêm 1 trang kiểm tra bên ngoài
 * (xem docs/GIAM-SAT-HE-THONG.md và scripts/uptime-check.js).
 */

const CHECK_EVERY_MS = 60_000; // kiểm tra mỗi phút: sự cố được báo trong vòng ~1 phút
const ERROR_DEDUPE_MS = 10 * 60_000; // cùng một lỗi chỉ báo lại sau 10 phút
const ERROR_MAX_PER_HOUR = 20;
const AI_WINDOW_MIN = 15;
const AI_MIN_CALLS = 5;           // ít hơn số lượt này thì chưa kết luận tỉ lệ lỗi
const AI_ERROR_RATE_WARN = 0.5;
const DB_SLOW_MS = 1500;
const JOB_STUCK_MIN = 30;
const LEVEL = { ok: 0, warn: 1, down: 2 };

function createHealthMonitor({ db, llm, env = {}, fetchImpl = globalThis.fetch, logger = console, now = () => Date.now() }) {
  const startedAt = now();
  let lastRun = 0;
  let lastStatus = 'ok';
  let lastAlertAt = 0;

  async function checkDb() {
    const t = now();
    try {
      await db.query('SELECT 1');
      const latencyMs = now() - t;
      return { ok: latencyMs < DB_SLOW_MS, latencyMs, ...(latencyMs >= DB_SLOW_MS ? { problem: `CSDL phản hồi chậm (${latencyMs} ms)` } : {}) };
    } catch (err) {
      logger.warn('[health] CSDL lỗi:', err.message); // chi tiết chỉ ghi log, không lộ ra /api/health/deep
      return { ok: false, down: true, problem: 'Không kết nối được cơ sở dữ liệu' };
    }
  }

  async function checkAi() {
    const configured = Boolean(llm?.available?.());
    if (!configured) return { ok: true, configured, note: 'Chưa có khóa AI – trợ lý trả lời bằng Hỏi đáp + trích dẫn văn bản' };
    try {
      // Chỉ tính lỗi người dùng thực sự gặp: bỏ lượt EMBED (lỗi thì tự chuyển sang tìm theo từ khóa) và lỗi đã được
      // cứu bằng lượt thành công cùng loại ngay sau đó (đổi khóa/đổi nhà cung cấp) – trước đây "hết khóa Gemini" nhưng
      // Groq vẫn trả lời bình thường cũng bị báo "AI lỗi".
      const { rows } = await db.query(
        `WITH w AS (SELECT * FROM ai_calls a WHERE created_at > now() - make_interval(mins => ?) AND task NOT IN ('TEST', 'EMBED'))
         SELECT COUNT(*) FILTER (WHERE ok)::int AS ok_calls,
                COUNT(*) FILTER (WHERE NOT ok AND NOT EXISTS (
                  SELECT 1 FROM ai_calls b WHERE b.ok AND b.task = w.task AND b.created_at >= w.created_at AND b.created_at < w.created_at + interval '90 seconds'))::int AS errors,
                COUNT(*) FILTER (WHERE NOT ok)::int AS raw_errors,
                (ARRAY_AGG(error_kind ORDER BY created_at DESC) FILTER (WHERE NOT ok))[1] AS last_error,
                COUNT(*) FILTER (WHERE NOT ok AND provider = 'GEMINI' AND error_kind IN ('NO_KEY', 'RATE_LIMIT', 'QUOTA'))::int AS gemini_exhausted
           FROM w`, [AI_WINDOW_MIN]);
      const { ok_calls: okCalls, errors, raw_errors: rawErrors, last_error: lastError, gemini_exhausted: geminiExhausted } = rows[0];
      const calls = okCalls + errors;
      const errorRate = calls ? errors / calls : 0;
      const bad = calls >= AI_MIN_CALLS && errorRate >= AI_ERROR_RATE_WARN;
      const note = geminiExhausted && !bad
        ? `Khóa Gemini đang hết hạn mức (${geminiExhausted} lượt), trợ lý đã tự chuyển sang nhà cung cấp khác – nên thêm khóa ở Cài đặt AI`
        : undefined;
      return {
        ok: !bad, configured, windowMinutes: AI_WINDOW_MIN, calls, errors, rawErrors, errorRate: Math.round(errorRate * 100) / 100, lastError: lastError || null,
        ...(note ? { note } : {}),
        ...(bad ? { problem: `AI lỗi ${errors}/${calls} lượt trong ${AI_WINDOW_MIN} phút (lỗi gần nhất: ${describeAiError(lastError)})` } : {}),
      };
    } catch (err) {
      logger.warn('[health] đọc thống kê AI lỗi:', err.message);
      return { ok: true, configured, note: 'Không đọc được thống kê AI' };
    }
  }

  async function checkJobs() {
    try {
      const { rows } = await db.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'FAILED' AND updated_at > now() - interval '24 hours')::int AS failed24h,
                COUNT(*) FILTER (WHERE status = 'RUNNING' AND locked_at < now() - make_interval(mins => ?))::int AS stuck
           FROM jobs`, [JOB_STUCK_MIN]);
      const { failed24h, stuck } = rows[0];
      const problems = [];
      if (failed24h) problems.push(`${failed24h} việc nền lỗi trong 24 giờ`);
      if (stuck) problems.push(`${stuck} việc nền chạy quá ${JOB_STUCK_MIN} phút`);
      return { ok: !problems.length, failed24h, stuck, ...(problems.length ? { problem: problems.join(', ') } : {}) };
    } catch (err) {
      logger.warn('[health] đọc hàng đợi lỗi:', err.message);
      return { ok: true, note: 'Không đọc được hàng đợi việc nền' };
    }
  }

  async function check() {
    const dbRes = await checkDb();
    const [ai, jobs] = dbRes.down ? [{ ok: true, note: 'bỏ qua vì CSDL lỗi' }, { ok: true, note: 'bỏ qua vì CSDL lỗi' }] : await Promise.all([checkAi(), checkJobs()]);
    const checks = { db: dbRes, ai, jobs };
    const problems = Object.values(checks).filter((c) => c.problem).map((c) => c.problem);
    const status = dbRes.down ? 'down' : problems.length ? 'warn' : 'ok';
    return { status, problems, checks, uptimeSeconds: Math.round((now() - startedAt) / 1000), checkedAt: new Date(now()).toISOString() };
  }

  function channels() {
    const list = [];
    if (env.ALERT_WEBHOOK_URL) list.push('webhook');
    if (env.ALERT_TELEGRAM_BOT_TOKEN && env.ALERT_TELEGRAM_CHAT_ID) list.push('telegram');
    return list;
  }

  /** Gửi 1 tin qua mọi kênh đã cấu hình; trả kết quả từng kênh [{channel, ok, error}]. */
  async function deliver(text) {
    const results = [];
    const run = async (channel, url, body) => {
      try {
        const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
        let detail = '';
        if (!r.ok) { try { detail = (await r.json()).description || ''; } catch { /* không phải JSON */ } }
        results.push({ channel, ok: Boolean(r.ok), error: r.ok ? null : `${r.status}${detail ? ` – ${detail}` : ''}` });
      } catch (err) {
        results.push({ channel, ok: false, error: err.name === 'TimeoutError' ? 'quá 8 giây không phản hồi' : err.message });
      }
    };
    // "text": Google Chat / Slack; "content": Discord (tối đa 2000 ký tự).
    if (env.ALERT_WEBHOOK_URL) await run('webhook', env.ALERT_WEBHOOK_URL, { text, content: text.slice(0, 1900) });
    if (env.ALERT_TELEGRAM_BOT_TOKEN && env.ALERT_TELEGRAM_CHAT_ID) {
      // Nhiều nơi nhận: ALERT_TELEGRAM_CHAT_ID=6964283955,-1001234567890 (cá nhân + nhóm)
      const ids = String(env.ALERT_TELEGRAM_CHAT_ID).split(/[,;\s]+/).filter(Boolean);
      for (const id of ids) {
        await run(ids.length > 1 ? `telegram ${id}` : 'telegram', `https://api.telegram.org/bot${env.ALERT_TELEGRAM_BOT_TOKEN}/sendMessage`, { chat_id: id, text, disable_web_page_preview: true });
      }
    }
    results.filter((x) => !x.ok).forEach((x) => logger.warn(`[alert] gửi qua ${x.channel} lỗi: ${x.error}`));
    return results;
  }

  async function send(text) { return (await deliver(text)).length; }

  function format(result, recovered) {
    const site = env.PUBLIC_BASE_URL || 'HHT Tuyển sinh';
    const time = new Date(now()).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    if (recovered) return `✅ ${site}: hệ thống đã hoạt động bình thường trở lại (${time}).`;
    const head = result.status === 'down' ? '🔴 SỰ CỐ' : '🟡 CẢNH BÁO';
    return `${head} – ${site} (${time})\n- ${result.problems.join('\n- ')}`;
  }

  /** Gửi 1 tin thử qua từng kênh đã cấu hình; trả kết quả từng kênh để hiện trên trang quản trị. */
  async function sendTest() {
    const time = new Date(now()).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    return deliver(`✅ Thử cảnh báo – ${env.PUBLIC_BASE_URL || 'HHT Tuyển sinh'} (${time}): kênh này sẽ nhận tin khi hệ thống có sự cố hoặc có thay đổi quan trọng.`);
  }

  // ---- Báo lỗi máy chủ NGAY (lỗi 500, lỗi chưa bắt) ----
  const recentErrors = new Map(); // khóa lỗi -> { at, count }
  let hourStart = now(); let sentThisHour = 0;
  /** Gửi ngay tin lỗi; cùng lỗi lặp lại trong 10 phút chỉ đếm, gửi lần sau kèm số lần lặp. */
  function reportError(err, { method = '', path = '', source = 'HTTP' } = {}) {
    if (!channels().length) return;
    const message = String(err?.message || err || 'Lỗi không rõ').slice(0, 300);
    const route = String(path).split('?')[0].replace(/\/[0-9a-f-]{8,}|\/\d+/gi, '/:id');
    const key = `${source}|${method}|${route}|${message.slice(0, 120)}`;
    const t = now();
    if (t - hourStart > 3_600_000) { hourStart = t; sentThisHour = 0; }
    const prev = recentErrors.get(key);
    if (prev && t - prev.at < ERROR_DEDUPE_MS) { prev.count += 1; return; }
    if (sentThisHour >= ERROR_MAX_PER_HOUR) return;
    sentThisHour += 1;
    recentErrors.set(key, { at: t, count: 0 });
    if (recentErrors.size > 200) recentErrors.clear();
    const time = new Date(t).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
    const repeats = prev?.count ? ` (lặp lại ${prev.count} lần trong 10 phút trước)` : '';
    const where = source === 'HTTP' ? `${method} ${route}` : source;
    deliver(`🔴 LỖI MÁY CHỦ – ${env.PUBLIC_BASE_URL || 'HHT Tuyển sinh'} (${time})\n${where}: ${message}${repeats}\nNgười dùng gặp lỗi "Lỗi máy chủ". Xem log trên Render để biết chi tiết.`).catch(() => {});
  }

  /** Gọi mỗi lượt scheduler (60s): kiểm tra và gửi ngay khi trạng thái xấu đi / hồi phục. */
  async function alertTick({ force = false } = {}) {
    if (!force && now() - lastRun < CHECK_EVERY_MS) return null;
    lastRun = now();
    const result = await check();
    const repeatMs = Math.max(15, Number(env.ALERT_REPEAT_MINUTES) || 60) * 60_000;
    const worse = LEVEL[result.status] > LEVEL[lastStatus];
    const stillBad = result.status !== 'ok' && now() - lastAlertAt >= repeatMs;
    const recovered = result.status === 'ok' && lastStatus !== 'ok';
    let sent = 0;
    if (worse || stillBad || recovered) {
      const text = format(result, recovered);
      if (result.status !== 'ok') logger.warn(`[health] ${text.replace(/\n/g, ' ')}`);
      sent = await send(text);
      lastAlertAt = result.status === 'ok' ? 0 : now();
    }
    lastStatus = result.status;
    return { ...result, alerted: sent > 0 };
  }

  return { check, alertTick, channels, sendTest, notify: deliver, reportError };
}

function describeAiError(kind) {
  return ({ RATE_LIMIT: 'hết hạn mức / gọi quá nhanh', AUTH: 'khóa API sai hoặc hết hạn', NO_KEY: 'hết khóa dùng được', BAD_REQUEST: 'yêu cầu không hợp lệ (sai tên model?)', SERVER: 'máy chủ AI lỗi', TIMEOUT: 'quá thời gian chờ', NETWORK: 'lỗi mạng' })[kind] || kind || 'không rõ';
}

module.exports = { createHealthMonitor };
