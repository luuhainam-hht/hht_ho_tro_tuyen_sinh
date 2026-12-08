'use strict';
/** Kiểm thử không cần CSDL: TOTP (vector RFC 6238), danh sách IP quản trị, kiểm tra nội dung tệp tải lên. */
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const totp = require('../src/utils/totp');
const { parseAllowlist, ipAllowed, adminIpGuard } = require('../src/middleware/securityExtras');
const { contentMatches } = require('../src/utils/fileSniff');

test('TOTP khớp vector chuẩn RFC 6238 và chống dùng lại mã', () => {
  const s = totp.base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(totp.codeAt(s, Math.floor(59 / 30)), '287082');
  assert.equal(totp.codeAt(s, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totp.codeAt(s, Math.floor(2000000000 / 30)), '279037');
  const now = 1111111109 * 1000;
  assert.equal(totp.verify(s, '081804', { now }), Math.floor(1111111109 / 30));
  assert.equal(totp.verify(s, '081804', { now, lastStep: Math.floor(1111111109 / 30) }), null);
  assert.equal(totp.verify(s, '12345', { now }), null);
  assert.equal(totp.normalizeRecovery('AB12-CD34 '), 'ab12cd34');
});

test('Danh sách IP quản trị: IPv4, dải CIDR, IPv6, IPv4 dạng ::ffff:', () => {
  const l = parseAllowlist('113.190.10.5, 10.0.0.0/8, 2001:db8::/32');
  assert.ok(ipAllowed(l, '113.190.10.5'));
  assert.ok(ipAllowed(l, '::ffff:10.2.3.4'));
  assert.ok(ipAllowed(l, '2001:db8::1'));
  assert.ok(!ipAllowed(l, '1.2.3.4'));
  assert.ok(!ipAllowed(l, ''));
  assert.equal(parseAllowlist(''), null);
  assert.throws(() => parseAllowlist('1.2.3.999'), /không phải địa chỉ IP/);
  assert.throws(() => parseAllowlist('10.0.0.0/40'), /không hợp lệ/);
});

test('Chặn trang quản trị/đăng nhập ngoài danh sách IP, trang công khai vẫn mở', async () => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(adminIpGuard('10.0.0.0/8', { warn() {} }));
  app.use((req, res) => res.json({ ok: true }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  await request(app).get('/api/admin/staff').set('X-Forwarded-For', '1.2.3.4').expect(403);
  await request(app).post('/api/auth/login').set('X-Forwarded-For', '1.2.3.4').expect(403);
  await request(app).get('/api/admin/staff').set('X-Forwarded-For', '10.1.1.1').expect(200);
  await request(app).get('/api/majors').set('X-Forwarded-For', '1.2.3.4').expect(200);
});

test('Tệp tải lên: nội dung phải đúng đuôi tên', () => {
  assert.ok(contentMatches('application/pdf', Buffer.from('%PDF-1.7\n...')));
  assert.ok(!contentMatches('application/pdf', Buffer.from('MZ\x90\x00 exe')));
  assert.ok(contentMatches('text/plain', Buffer.from('﻿Thông báo tuyển sinh 2026')));
  assert.ok(!contentMatches('text/plain', Buffer.from('<!DOCTYPE html><script>alert(1)</script>')));
  assert.ok(!contentMatches('text/plain', Buffer.from([0x41, 0x00, 0x42, 0x43])));
  assert.ok(!contentMatches('text/csv', Buffer.from([0xff, 0xfe, 0xfd, 0x41])));
  assert.ok(contentMatches('image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])));
  assert.ok(!contentMatches('application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.from('PK\x03\x04 xl/workbook.xml')));
});

test('Mật khẩu dễ đoán bị chặn: từ hay bị dò + số/ký tự, dãy số, ít ký tự; cụm từ dài vẫn được', () => {
  const { predictableReason, assertStrongPassword } = require('../src/utils/passwordPolicy');
  for (const p of ['Matkhau@2026', 'Hht123456!', 'Admin2026!!', 'Password123', 'TuyenSinh2026', '1234567890', 'aaaa1111aaaa', 'Quản trị 2026']) {
    assert.ok(predictableReason(p), `phải chặn ${p}`);
  }
  for (const p of ['MatKhauTest2026', 'DanhGia2026moi', 'toi di hoc luc 7 gio sang', 'Ca phe sua 3 ly!']) assert.equal(predictableReason(p), null, p);
  assert.throws(() => assertStrongPassword('Matkhau@2026', 'tuvan1'), /quá dễ đoán/);
});
