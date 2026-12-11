/**
 * apiClient: fetch JSON + retry cho 429/502/503 (Neon cold start, Render đánh thức, rate-limit).
 * Không retry lỗi 4xx khác: lặp lại một yêu cầu sai chỉ làm chậm người dùng.
 */
(function () {
  'use strict';
  const RETRY_STATUSES = new Set([429, 502, 503]);
  const API_MAX_ATTEMPTS = 3;
  const API_RETRY_BASE_MS = 1000; // 1s, 2s, 3s – đủ cho Render free đánh thức
  const API_MAX_SILENT_WAIT_MS = 5000; // chờ lâu hơn thì báo lỗi ngay (người dùng tự quyết định thử lại)
  const TOKEN_KEY = 'hht.token';

  function getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; }
  }
  function setToken(token) {
    try { token ? sessionStorage.setItem(TOKEN_KEY, token) : sessionStorage.removeItem(TOKEN_KEY); } catch { /* chế độ riêng tư */ }
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /**
   * Nguồn thí sinh biết tới trang (lần đầu vào trong 30 ngày): utm_source, fbclid/gclid hoặc trang giới thiệu
   * (Facebook, Google, Zalo, TikTok…). Gửi kèm header X-HHT-Source khi đăng ký/đặt lịch/gửi câu hỏi để
   * Phòng Tuyển sinh biết kênh nào mang lại thí sinh. Không chứa thông tin cá nhân.
   */
  const SRC_KEY = 'hht.src';
  const SRC_TTL_MS = 30 * 24 * 3600 * 1000;
  const SRC_HOSTS = [[/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'facebook'], [/(^|\.)google\./, 'google'], [/(^|\.)(zalo\.me|zaloapp\.com|zalo\.vn)$/, 'zalo'],
    [/(^|\.)tiktok\.com$/, 'tiktok'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'], [/(^|\.)hht\.edu\.vn$/, 'hht.edu.vn'], [/(^|\.)bing\.com$/, 'bing']];
  function detectSource() {
    try {
      const q = new URLSearchParams(location.search);
      let src = (q.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 40);
      if (!src && q.get('fbclid')) src = 'facebook';
      if (!src && q.get('gclid')) src = 'google';
      if (!src && q.get('zarsrc')) src = 'zalo';
      if (!src && document.referrer) {
        const host = new URL(document.referrer).hostname.replace(/^www\./, '').toLowerCase();
        if (host === location.hostname.replace(/^www\./, '')) return null; // đi giữa các trang của mình: giữ nguồn cũ
        src = (SRC_HOSTS.find(([re]) => re.test(host)) || [null, host.replace(/[^a-z0-9.-]/g, '').slice(0, 40)])[1];
      }
      return `${src || 'direct'}|${location.pathname.slice(0, 80)}`;
    } catch { return null; }
  }
  const SOURCE = (() => {
    const now = Date.now();
    try {
      const old = JSON.parse(localStorage.getItem(SRC_KEY) || 'null');
      const fresh = detectSource();
      // Giữ nguồn lần đầu; chỉ thay khi đã quá 30 ngày hoặc lần này đến từ một kênh cụ thể (không phải vào thẳng).
      if (old && now - old.t < SRC_TTL_MS && (!fresh || fresh.startsWith('direct|'))) return old.v;
      if (!fresh) return old?.v || null;
      localStorage.setItem(SRC_KEY, JSON.stringify({ v: fresh, t: now }));
      return fresh;
    } catch { return detectSource(); }
  })();

  async function request(method, path, body) {
    for (let attempt = 1; ; attempt += 1) {
      let res;
      try {
        const headers = { Accept: 'application/json' };
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const token = getToken();
        if (token) headers.Authorization = `Bearer ${token}`;
        if (SOURCE && method !== 'GET') headers['X-HHT-Source'] = encodeURI(SOURCE);
        res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      } catch (networkErr) {
        if (attempt >= API_MAX_ATTEMPTS) throw new Error('Mất kết nối mạng, vui lòng thử lại.');
        await sleep(API_RETRY_BASE_MS * attempt);
        continue;
      }
      if (RETRY_STATUSES.has(res.status) && attempt < API_MAX_ATTEMPTS) {
        const retryAfter = Number(res.headers.get('Retry-After'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : API_RETRY_BASE_MS * attempt;
        // Bị giới hạn tần suất lâu (vd 60 giây): báo ngay cho người dùng thay vì để "Đang trả lời…" treo cả phút.
        if (waitMs <= API_MAX_SILENT_WAIT_MS) {
          await sleep(waitMs);
          continue;
        }
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const hadToken = Boolean(getToken());
        if (res.status === 401) setToken(null);
        // Trang quản trị nghe sự kiện này: phiên hết hạn (bỏ máy lâu) -> về màn hình đăng nhập;
        // bị yêu cầu bật xác thực 2 lớp giữa chừng -> mở màn hình cài đặt.
        if ((res.status === 401 && hadToken) || data.code === 'MUST_SETUP_2FA') {
          try { window.dispatchEvent(new CustomEvent('hht:auth', { detail: { status: res.status, code: data.code || null } })); } catch { /* trình duyệt cũ */ }
        }
        const err = new Error(data.error || `Lỗi ${res.status}`);
        err.status = res.status;
        err.code = data.code;
        err.details = data.details;
        throw err;
      }
      return data;
    }
  }

  /** Tải tệp (upload FormData hoặc tải về blob) – không retry để tránh gửi tệp hai lần. */
  async function raw(method, path, body) {
    const headers = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    // Đối tượng thường -> gửi JSON (vd: xuất Excel theo lựa chọn); FormData/Blob gửi nguyên.
    if (body && typeof body === 'object' && !(body instanceof FormData) && !(body instanceof Blob)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const res = await fetch(path, { method, headers, body });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const err = new Error(data.error || `Lỗi ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res;
  }

  window.apiClient = {
    raw,
    get: (p) => request('GET', p),
    post: (p, b = {}) => request('POST', p, b),
    put: (p, b = {}) => request('PUT', p, b),
    del: (p) => request('DELETE', p),
    getToken,
    setToken,
  };
})();
