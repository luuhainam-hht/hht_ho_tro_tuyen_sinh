/**
 * Tab "Đội ngũ tư vấn": thẻ cán bộ tư vấn (ảnh, số gọi/Zalo, giới thiệu) hiện ở trang Liên hệ.
 *  - Phòng Tuyển sinh / Quản trị: thêm, sửa, đổi ảnh, ẩn/hiện, sắp xếp, xóa; gắn thẻ với tài khoản của cô/thầy.
 *  - Cán bộ được gắn thẻ: chỉ thấy "Thẻ của tôi", tự đổi ảnh và thông tin của mình.
 * Ảnh được cắt vuông + thu nhỏ còn 480×480 ngay trên trình duyệt (ảnh điện thoại 5–10 MB -> ~60 KB) rồi mới gửi.
 */
(function () {
  'use strict';
  const PHOTO_SIZE = 480;
  const MAX_DATA_URL = 680 * 1024;   // ~512 KB ảnh sau base64
  let cards = [];
  let staffList = [];

  const initials = (name) => {
    const w = String(name || '').replace(/\(.*?\)/g, ' ').replace(/^(cô|thầy|ms\.?|mr\.?)\s+/i, '').trim().split(/\s+/);
    return (w[w.length - 1] || '?').slice(0, 2).toUpperCase();
  };
  const fmtPhone = (p) => (p && /^0\d{9}$/.test(p) ? `${p.slice(0, 4)} ${p.slice(4, 7)} ${p.slice(7)}` : p || '');

  /** Ảnh ở đường quản trị cần mã đăng nhập -> tải bằng fetch rồi gắn blob URL (thẻ đang ẩn vẫn xem được). */
  const blobCache = new Map();
  async function loadPhoto(img, url) {
    if (!url) return;
    try {
      if (!blobCache.has(url)) {
        const res = await fetch(url, { headers: { Authorization: `Bearer ${apiClient.getToken()}` } });
        if (!res.ok) throw new Error(String(res.status));
        blobCache.set(url, URL.createObjectURL(await res.blob()));
      }
      img.src = blobCache.get(url);
    } catch { img.replaceWith(el('span', {}, '?')); }
  }
  function avatar(card, { size = 'md', pending = null } = {}) {
    const box = el('div', { class: `cc-avatar cc-avatar--${size}`, 'aria-hidden': 'true' });
    if (pending) box.append(el('img', { src: pending, alt: '' }));
    else if (card?.photoUrl) { const img = el('img', { alt: '' }); box.append(img); loadPhoto(img, card.photoUrl); } else box.append(el('span', {}, initials(card?.fullName)));
    return box;
  }

  /** Chọn ảnh (máy tính: chọn tệp; điện thoại: chụp hoặc chọn từ thư viện) -> data URL JPEG 480×480. */
  function pickPhoto() {
    return new Promise((resolve) => {
      const input = el('input', { type: 'file', accept: 'image/*', class: 'hidden' });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return resolve(null);
        if (!/^image\//.test(file.type)) { toast('Vui lòng chọn tệp ảnh (JPG, PNG…)', 'error'); return resolve(null); }
        if (file.size > 25 * 1024 * 1024) { toast('Ảnh quá lớn (tối đa 25 MB)', 'error'); return resolve(null); }
        try { resolve(await squarePhoto(file)); } catch { toast('Không đọc được ảnh này, hãy thử ảnh khác (JPG/PNG)', 'error'); resolve(null); }
      });
      document.body.append(input);
      input.click();
    });
  }
  async function squarePhoto(file) {
    // createImageBitmap xoay ảnh theo EXIF (ảnh chụp dọc từ điện thoại không bị nằm ngang).
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const side = Math.min(bmp.width, bmp.height);
    const sx = (bmp.width - side) / 2;
    const sy = bmp.height > bmp.width ? (bmp.height - side) * 0.25 : 0;   // ảnh dọc: lấy lệch lên trên (khuôn mặt)
    const canvas = el('canvas');
    canvas.width = PHOTO_SIZE; canvas.height = PHOTO_SIZE;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);        // ảnh PNG trong suốt -> nền trắng
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, sx, sy, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    bmp.close?.();
    for (const q of [0.86, 0.75, 0.6]) {
      const url = canvas.toDataURL('image/jpeg', q);
      if (url.length <= MAX_DATA_URL) return url;
    }
    throw new Error('too big');
  }

  /** Thẻ xem trước đúng như trên trang Liên hệ. */
  function preview(card, pending) {
    const zalo = card.zaloPhone || card.phone;
    return el('article', { class: 'person-card person-card--preview' },
      el('div', { class: `avatar${pending || card.photoUrl ? ' avatar--photo' : ''}` }, pending || card.photoUrl ? avatar(card, { size: 'fill', pending }) : initials(card.fullName)),
      el('div', { class: 'person-info' }, el('h3', {}, card.fullName || 'Họ tên'), el('span', { class: 'person-role' }, card.position || 'Cán bộ tư vấn tuyển sinh'),
        card.phone ? el('span', { class: 'person-phone' }, fmtPhone(card.phone)) : el('span', { class: 'small muted' }, 'Chưa có số điện thoại')),
      card.intro ? el('p', { class: 'person-intro' }, card.intro) : null,
      card.phone ? el('div', { class: 'person-actions' }, el('span', { class: 'btn btn--sm btn--primary' }, 'Gọi'), zalo ? el('span', { class: 'btn btn--sm btn--zalo' }, 'Zalo') : null) : null);
  }

  /** Form sửa thẻ (dùng chung: quản lý / tự sửa). */
  async function editor(card, { self }) {
    const manage = !self;
    let pendingPhoto = null;
    const d = card || { isVisible: true, position: 'Cán bộ tư vấn tuyển sinh' };
    const photoBox = el('div', { class: 'cc-photo-row' });
    const intro = el('textarea', { name: 'intro', rows: '3', maxlength: '300', placeholder: 'Vd: Tư vấn hệ 9+, trung cấp; hỗ trợ làm hồ sơ online' }, d.intro || '');
    const counter = el('span', { class: 'hint' }, `${(d.intro || '').length}/300`);
    intro.addEventListener('input', () => { counter.textContent = `${intro.value.length}/300`; });
    function drawPhoto() {
      photoBox.replaceChildren(avatar({ ...d, photoUrl: d.photoUrl }, { size: 'lg', pending: pendingPhoto }),
        el('div', { class: 'stack-xs' },
          el('button', { type: 'button', class: 'btn btn--sm', 'data-role': 'pick' }, d.photoUrl || pendingPhoto ? 'Đổi ảnh' : 'Chọn / chụp ảnh'),
          el('span', { class: 'hint' }, 'Ảnh chân dung, mặt ở giữa khung. Ảnh tự cắt vuông và thu nhỏ.'),
          pendingPhoto ? el('span', { class: 'badge badge--go' }, 'Ảnh mới – bấm Lưu để cập nhật') : null));
      $('[data-role="pick"]', photoBox).addEventListener('click', async () => { const p = await pickPhoto(); if (p) { pendingPhoto = p; drawPhoto(); } });
    }
    drawPhoto();
    const fields = [
      photoBox,
      el('label', {}, 'Họ tên hiển thị *', el('input', { name: 'fullName', required: true, minlength: '2', maxlength: '80', value: d.fullName || '', placeholder: 'Vd: Cô Nguyễn Thị Thương' })),
      el('label', {}, 'Chức danh / đơn vị', el('input', { name: 'position', maxlength: '120', value: d.position || '', placeholder: 'Vd: Cán bộ tư vấn – Khoa CNTT' })),
      el('div', { class: 'grid-2' },
        el('label', {}, 'Số điện thoại (gọi)', el('input', { name: 'phone', type: 'tel', inputmode: 'tel', maxlength: '15', value: fmtPhone(d.phone), placeholder: '09xx xxx xxx' })),
        el('label', {}, 'Số Zalo', el('input', { name: 'zaloPhone', type: 'tel', inputmode: 'tel', maxlength: '15', value: fmtPhone(card?.zaloPhone && card.zaloPhone !== card.phone ? card.zaloPhone : ''), placeholder: 'Để trống: dùng số gọi' }))),
      el('label', {}, 'Email (không bắt buộc)', el('input', { name: 'email', type: 'email', maxlength: '254', value: d.email || '' })),
      el('label', {}, 'Giới thiệu ngắn (hiện dưới tên)', intro, counter),
      manage ? el('label', {}, 'Tài khoản tự cập nhật thẻ này', el('select', { name: 'staffId' },
        el('option', { value: '' }, '— Chưa gắn (chỉ Phòng Tuyển sinh sửa) —'),
        [...new Set(staffList.map((s) => s.roleLabel))].map((label) => el('optgroup', { label },
          staffList.filter((s) => s.roleLabel === label).map((s) => {
            const other = s.cardId && s.cardId !== card?.id;
            return el('option', { value: s.id, selected: d.staffId === s.id, disabled: other }, `${s.fullName} (${s.username})${other ? ` – đã gắn thẻ ${s.cardName}` : ''}`);
          })))),
      el('span', { class: 'hint' }, 'Chỉ hiện tài khoản Cán bộ tư vấn và Phòng Tuyển sinh. Gắn tài khoản của cô/thầy để họ tự đổi ảnh, số Zalo, giới thiệu ở tab này. Chưa có tài khoản: tạo ở tab "Tài khoản cán bộ" với vai trò Cán bộ tư vấn.')) : null,
      manage ? el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'isVisible', checked: d.isVisible !== false }), el('span', {}, 'Hiện trên trang Liên hệ')) : null,
    ];
    return admin.formDialog({
      title: card ? (self ? 'Sửa thẻ liên hệ của tôi' : `Sửa thẻ: ${card.fullName}`) : 'Thêm cán bộ tư vấn',
      intro: self ? 'Thông tin này hiện công khai trên trang Liên hệ để thí sinh gọi/nhắn Zalo cho bạn.' : null,
      fields, okText: 'Lưu',
      async onSubmit(data) {
        const body = { fullName: data.fullName, position: data.position, phone: data.phone, zaloPhone: data.zaloPhone, email: data.email, intro: data.intro };
        if (manage) Object.assign(body, { staffId: data.staffId ? Number(data.staffId) : null, isVisible: Boolean(data.isVisible) });
        let saved;
        if (self) saved = (await apiClient.put('/api/admin/contact-cards/me', body)).card;
        else if (card) saved = (await apiClient.put(`/api/admin/contact-cards/${card.id}`, body)).card;
        else saved = (await apiClient.post('/api/admin/contact-cards', body)).card;
        if (pendingPhoto) await uploadPhoto(saved, pendingPhoto, { self });
        toast('Đã lưu – trang Liên hệ cập nhật ngay', 'ok');
        return true;
      },
    });
  }

  function uploadPhoto(card, image, { self }) {
    return apiClient.put(self ? '/api/admin/contact-cards/me/photo' : `/api/admin/contact-cards/${card.id}/photo`, { image });
  }

  // ---------------- Quản lý (Phòng Tuyển sinh / Quản trị) ----------------
  function managerView() {
    const shown = cards.filter((c) => c.isVisible).length;
    return [
      el('div', { class: 'toolbar' },
        el('button', { class: 'btn btn--primary', 'data-action': 'cc-new' }, 'Thêm cán bộ tư vấn'),
        el('a', { class: 'btn', href: '/lien-he.html', target: '_blank', rel: 'noopener' }, 'Xem trang Liên hệ ↗')),
      el('p', { class: 'small muted' }, `${shown}/${cards.length} thẻ đang hiện trên trang Liên hệ, theo thứ tự dưới đây. `,
        'Gắn tài khoản cho cô/thầy (nút "Sửa") để họ tự đăng nhập đổi ảnh, số Zalo, giới thiệu – Phòng Tuyển sinh không cần làm thay. Trợ lý AI cũng đọc số điện thoại ở đây.'),
      cards.length ? el('ul', { class: 'cc-grid' }, cards.map((c, idx) => el('li', { class: `cc-card${c.isVisible ? '' : ' cc-card--hidden'}` },
        el('div', { class: 'cc-card-photo' }, avatar(c, { size: 'lg' }),
          el('button', { type: 'button', class: 'btn btn--sm cc-photo-btn', 'data-action': 'cc-photo', 'data-id': c.id }, c.hasPhoto ? 'Đổi ảnh' : 'Thêm ảnh')),
        el('div', { class: 'cc-card-body' },
          el('strong', {}, c.fullName), el('span', { class: 'small muted' }, c.position),
          el('span', {}, c.phone ? fmtPhone(c.phone) : el('em', { class: 'small muted' }, 'Chưa có số'), c.zaloPhone && c.zaloPhone !== c.phone ? el('span', { class: 'small muted' }, ` · Zalo ${fmtPhone(c.zaloPhone)}`) : null),
          el('div', { class: 'cc-badges' },
            el('span', { class: `badge ${c.isVisible ? 'badge--go' : ''}` }, c.isVisible ? 'Đang hiện' : 'Đang ẩn'),
            c.staffUsername ? el('span', { class: 'badge', title: 'Cán bộ tự cập nhật bằng tài khoản này' }, `Tự sửa: ${c.staffUsername}`) : el('span', { class: 'badge badge--warn' }, 'Chưa gắn tài khoản'))),
        el('div', { class: 'cc-card-actions' },
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'cc-move', 'data-id': c.id, 'data-dir': '-1', disabled: idx === 0, 'aria-label': `Đưa ${c.fullName} lên` }, '↑'),
          el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'cc-move', 'data-id': c.id, 'data-dir': '1', disabled: idx === cards.length - 1, 'aria-label': `Đưa ${c.fullName} xuống` }, '↓'),
          el('button', { class: 'btn btn--sm', 'data-action': 'cc-edit', 'data-id': c.id }, 'Sửa'),
          el('button', { class: 'btn btn--sm', 'data-action': 'cc-visible', 'data-id': c.id }, c.isVisible ? 'Ẩn' : 'Hiện'),
          c.hasPhoto ? el('button', { class: 'btn btn--sm btn--ghost', 'data-action': 'cc-photo-del', 'data-id': c.id }, 'Xóa ảnh') : null,
          el('button', { class: 'btn btn--sm btn--ghost text-stop', 'data-action': 'cc-del', 'data-id': c.id }, 'Xóa'))))) : el('p', { class: 'note' }, 'Chưa có thẻ nào. Bấm "Thêm cán bộ tư vấn".'),
    ];
  }

  // ---------------- Thẻ của tôi (cán bộ tự sửa) ----------------
  function selfView(card) {
    if (!card) {
      return el('div', { class: 'panel' }, el('h3', {}, 'Thẻ liên hệ của tôi'),
        el('p', {}, 'Tài khoản của bạn chưa được gắn với thẻ nào trên trang Liên hệ.'),
        el('p', { class: 'small muted mb-0' }, 'Nhờ Phòng Tuyển sinh vào tab "Đội ngũ tư vấn" › Sửa thẻ của bạn › chọn tài khoản của bạn ở mục "Tài khoản tự cập nhật thẻ này". Sau đó bạn tự đổi ảnh và thông tin tại đây.'));
    }
    return el('div', { class: 'cc-self' },
      el('div', { class: 'panel' }, el('h3', {}, 'Thẻ liên hệ của tôi'),
        el('p', { class: 'small muted' }, card.isVisible ? 'Thẻ đang hiện trên trang Liên hệ. Thí sinh bấm Gọi/Zalo sẽ liên hệ trực tiếp với bạn.' : 'Thẻ đang tạm ẩn khỏi trang Liên hệ (Phòng Tuyển sinh bật lại).'),
        el('div', { class: 'btn-row' },
          el('button', { class: 'btn btn--primary', 'data-action': 'cc-self-edit' }, 'Sửa thông tin'),
          el('button', { class: 'btn', 'data-action': 'cc-self-photo' }, card.hasPhoto ? 'Đổi ảnh' : 'Thêm ảnh'),
          card.hasPhoto ? el('button', { class: 'btn btn--ghost', 'data-action': 'cc-self-photo-del' }, 'Xóa ảnh') : null)),
      el('div', {}, el('p', { class: 'small muted' }, 'Xem trước trên trang Liên hệ:'), preview(card)));
  }

  let myCard = null;
  admin.register({
    id: 'contact-cards', title: 'Đội ngũ tư vấn', perm: 'CONTACT_CARD_SELF', events: ['CATALOG_UPDATED'],
    async render(root) {
      if (admin.can('CONTACT_CARD_MANAGE')) {
        const res = await apiClient.get('/api/admin/contact-cards');
        cards = res.cards; staffList = res.staff;
        root.replaceChildren(...managerView());
      } else {
        myCard = (await apiClient.get('/api/admin/contact-cards/me')).card;
        root.replaceChildren(selfView(myCard));
      }
    },
  });

  const byId = (b) => cards.find((c) => String(c.id) === b.dataset.id);
  async function run(fn, b) {
    if (b) b.disabled = true;
    try { await fn(); admin.reload(); } catch (e) { toast(e.message, 'error'); } finally { if (b) b.disabled = false; }
  }
  actionDelegate.register({
    async 'cc-new'() { if (await editor(null, { self: false })) admin.reload(); },
    async 'cc-edit'(b) { if (await editor(byId(b), { self: false })) admin.reload(); },
    async 'cc-photo'(b) {
      const img = await pickPhoto();
      if (img) await run(async () => { await uploadPhoto(byId(b), img, { self: false }); toast('Đã cập nhật ảnh', 'ok'); }, b);
    },
    async 'cc-photo-del'(b) {
      const c = byId(b);
      if (!(await confirmDialog(`Xóa ảnh của ${c.fullName}? Trang Liên hệ sẽ hiện chữ viết tắt thay cho ảnh.`, { okText: 'Xóa ảnh', danger: true }))) return;
      await run(() => apiClient.del(`/api/admin/contact-cards/${c.id}/photo`), b);
    },
    async 'cc-visible'(b) { const c = byId(b); await run(() => apiClient.put(`/api/admin/contact-cards/${c.id}`, { isVisible: !c.isVisible }), b); },
    async 'cc-del'(b) {
      const c = byId(b);
      if (!(await confirmDialog(`Xóa thẻ "${c.fullName}" khỏi trang Liên hệ? Nếu chỉ muốn tạm không hiện, hãy bấm "Ẩn".`, { okText: 'Xóa thẻ', danger: true }))) return;
      await run(() => apiClient.del(`/api/admin/contact-cards/${c.id}`), b);
    },
    async 'cc-move'(b) {
      const idx = cards.findIndex((c) => String(c.id) === b.dataset.id);
      const to = idx + Number(b.dataset.dir);
      if (to < 0 || to >= cards.length) return;
      const ids = cards.map((c) => c.id);
      [ids[idx], ids[to]] = [ids[to], ids[idx]];
      await run(() => apiClient.put('/api/admin/contact-cards/order', { ids }), b);
    },
    async 'cc-self-edit'() { if (await editor(myCard, { self: true })) admin.reload(); },
    async 'cc-self-photo'(b) {
      const img = await pickPhoto();
      if (img) await run(async () => { await uploadPhoto(myCard, img, { self: true }); toast('Đã cập nhật ảnh của bạn', 'ok'); }, b);
    },
    async 'cc-self-photo-del'(b) { if (await confirmDialog('Xóa ảnh của bạn trên trang Liên hệ?', { okText: 'Xóa ảnh', danger: true })) await run(() => apiClient.del('/api/admin/contact-cards/me/photo'), b); },
  });
})();
