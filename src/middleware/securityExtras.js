'use strict';
/**
 * Lớp bảo vệ bổ sung (ngoài helmet/CSP):
 *  - Permissions-Policy: tắt micro, định vị, thanh toán, USB… chỉ cho camera trên chính trang (quét QR lịch hẹn).
 *  - Cache-Control: no-store cho API quản trị/đăng nhập: dữ liệu cá nhân thí sinh, danh sách cán bộ không bị lưu
 *    vào bộ nhớ đệm trình duyệt hay proxy (máy tính dùng chung ở phòng tuyển sinh).
 *  - ADMIN_IP_ALLOWLIST (tùy chọn): chỉ các IP/dải IP liệt kê mới vào được trang quản trị và đăng nhập cán bộ.
 */
const net = require('node:net');
const { HttpError } = require('../utils/httpError');

const PERMISSIONS_POLICY = [
  'camera=(self)', 'microphone=()', 'geolocation=()', 'payment=()', 'usb=()', 'serial=()', 'bluetooth=()',
  'magnetometer=()', 'gyroscope=()', 'accelerometer=()', 'display-capture=()', 'browsing-topics=()',
].join(', ');

function permissionsPolicy(_req, res, next) {
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  next();
}

const NO_STORE_PREFIXES = ['/api/admin', '/api/auth'];
function noStoreSensitive(req, res, next) {
  if (NO_STORE_PREFIXES.some((p) => req.path === p || req.path.startsWith(`${p}/`))) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

/** "1.2.3.4, 10.0.0.0/8, 2001:db8::/32" -> BlockList; mục sai định dạng ném lỗi lúc khởi động (không âm thầm mở cửa). */
function parseAllowlist(text) {
  const items = String(text || '').split(/[,\s]+/).map((s) => s.trim()).filter(Boolean);
  if (!items.length) return null;
  const list = new net.BlockList();
  for (const item of items) {
    const [addr, bits] = item.split('/');
    const type = net.isIPv6(addr) ? 'ipv6' : net.isIPv4(addr) ? 'ipv4' : null;
    if (!type) throw new Error(`ADMIN_IP_ALLOWLIST: "${item}" không phải địa chỉ IP hợp lệ`);
    if (bits === undefined) list.addAddress(addr, type);
    else {
      const n = Number(bits);
      if (!Number.isInteger(n) || n < 0 || n > (type === 'ipv4' ? 32 : 128)) throw new Error(`ADMIN_IP_ALLOWLIST: dải "${item}" không hợp lệ`);
      list.addSubnet(addr, n, type);
    }
  }
  return list;
}

const normalizeIp = (ip) => String(ip || '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1');

function ipAllowed(list, ip) {
  if (!list) return true;
  const a = normalizeIp(ip);
  if (net.isIPv4(a)) return list.check(a, 'ipv4');
  if (net.isIPv6(a)) return list.check(a, 'ipv6');
  return false;
}

/** Chặn trang quản trị + đăng nhập ngoài danh sách IP cho phép. Không cấu hình = không giới hạn. */
function adminIpGuard(allowlistText, logger = console) {
  const list = parseAllowlist(allowlistText);
  if (!list) return (_req, _res, next) => next();
  const guarded = ['/api/admin', '/api/auth/login'];
  return (req, _res, next) => {
    if (!guarded.some((p) => req.path === p || req.path.startsWith(`${p}/`))) return next();
    if (ipAllowed(list, req.ip)) return next();
    logger.warn?.(`[security] chặn truy cập quản trị từ IP ngoài danh sách: ${req.ip} ${req.method} ${req.path}`);
    return next(new HttpError(403, 'Trang quản trị chỉ truy cập được từ mạng của Nhà trường'));
  };
}

module.exports = { permissionsPolicy, noStoreSensitive, adminIpGuard, parseAllowlist, ipAllowed, PERMISSIONS_POLICY };
