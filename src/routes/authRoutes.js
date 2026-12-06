'use strict';
const express = require('express');
const v = require('../utils/validate');
const ah = require('../utils/asyncHandler');
const { requireAuth } = require('../middleware/auth');

module.exports = function authRoutes({ authService }) {
  const r = express.Router();
  const authAny = requireAuth(authService, { allowPasswordChangePending: true });

  r.post('/login', ah(async (req, res) => {
    const username = v.str(req.body, 'username', { label: 'Tên đăng nhập', required: true, max: 50 }).toLowerCase();
    const password = v.str(req.body, 'password', { label: 'Mật khẩu', required: true, max: 200 });
    res.json(await authService.login({
      username, password, ip: req.ip, userAgent: req.get('user-agent') || null,
      deviceToken: v.str(req.body, 'deviceToken', { max: 64 }) || null,
      remember: req.body?.remember === true || req.body?.remember === 'on' || req.body?.remember === 'true',
    }));
  }));
  // Bước 2: mã 6 số gửi qua Telegram (hoặc mã dự phòng). Chung giới hạn tần suất với /login.
  r.post('/login/2fa', ah(async (req, res) => {
    res.json(await authService.loginSecondFactor({
      challenge: v.str(req.body, 'challenge', { required: true, max: 64 }),
      code: v.str(req.body, 'code', { label: 'Mã xác nhận', required: true, max: 20 }),
      ip: req.ip, userAgent: req.get('user-agent') || null,
    }));
  }));
  // Trang đăng nhập hỏi 2 giây/lần xem đã bấm "Đúng là tôi" trên Telegram chưa (mã phiên là UUID ngẫu nhiên,
  // không đoán được; đặt ngoài /login để không bị giới hạn 10 lần/15 phút).
  r.post('/challenge-status', ah(async (req, res) => {
    res.json(await authService.pollChallenge({ challenge: v.str(req.body, 'challenge', { required: true, max: 64 }), ip: req.ip, userAgent: req.get('user-agent') || null }));
  }));
  r.get('/security', authAny, ah(async (req, res) => res.json(await authService.securityStatus(req.user))));
  r.post('/telegram/link', authAny, ah(async (req, res) => res.json(await authService.startTelegramLink({ actor: req.user }))));
  r.post('/telegram/unlink', authAny, ah(async (req, res) => res.json(await authService.unlinkTelegram({
    actor: req.user, ip: req.ip, password: v.str(req.body, 'password', { label: 'Mật khẩu', required: true, max: 200 }),
  }))));
  r.post('/recovery-codes', authAny, ah(async (req, res) => res.json(await authService.regenerateRecoveryCodes({
    actor: req.user, ip: req.ip, password: v.str(req.body, 'password', { label: 'Mật khẩu', max: 200 }),
  }))));
  r.delete('/devices', authAny, ah(async (req, res) => res.json(await authService.forgetDevices({ actor: req.user, ip: req.ip }))));
  r.delete('/devices/:id', authAny, ah(async (req, res) => res.json(await authService.forgetDevices({ actor: req.user, ip: req.ip, deviceId: v.idParam(req.params) }))));
  r.post('/logout', authAny, ah(async (req, res) => { await authService.logout(req.authToken); res.json({ ok: true }); }));
  r.get('/me', authAny, (req, res) => res.json({ user: req.user, policy: { passwordMinLength: authService.policy().passwordMinLength } }));
  r.post('/change-password', authAny, ah(async (req, res) => {
    res.json(await authService.changePassword({
      actor: req.user, token: req.authToken, ip: req.ip,
      currentPassword: v.str(req.body, 'currentPassword', { label: 'Mật khẩu hiện tại', required: true, max: 200 }),
      newPassword: v.str(req.body, 'newPassword', { label: 'Mật khẩu mới', required: true, max: 200 }),
    }));
  }));
  return r;
};
