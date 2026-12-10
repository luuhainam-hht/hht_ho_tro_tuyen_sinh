/**
 * Tải ảnh lên (ảnh ngành, ảnh tin tức): trình duyệt xoay đúng chiều (EXIF), thu nhỏ cạnh dài ≤ maxSide,
 * nén JPEG tới khi ≤ 780 KB rồi gửi data URL -> /api/admin/media. Trả { id, url }.
 */
(function () {
  'use strict';
  const LIMIT = 780 * 1024;
  async function uploadImage(file, { purpose = 'GENERAL', maxSide = 1600, alt = '' } = {}) {
    if (!file || !/^image\/(jpeg|png|webp|heic|heif)/i.test(file.type || 'image/jpeg')) throw new Error('Chỉ chọn tệp ảnh (JPG, PNG, WebP)');
    if (file.size > 25 * 1024 * 1024) throw new Error('Ảnh gốc quá lớn (tối đa 25 MB)');
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('Không đọc được ảnh – thử ảnh JPG/PNG khác'); });
    let side = maxSide; let dataUrl = null;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      for (const q of [0.85, 0.75, 0.65]) {
        dataUrl = canvas.toDataURL('image/jpeg', q);
        if (dataUrl.length * 0.75 <= LIMIT) break;
      }
      if (dataUrl.length * 0.75 <= LIMIT) break;
      side = Math.round(side * 0.75);
    }
    return apiClient.post('/api/admin/media', { dataUrl, purpose, alt });
  }
  /** Mở hộp chọn tệp, trả mảng File (rỗng nếu bỏ qua). */
  function pickFiles({ multiple = false } = {}) {
    return new Promise((resolve) => {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', multiple });
      input.addEventListener('change', () => resolve([...input.files]));
      input.click();
    });
  }
  admin.uploadImage = uploadImage;
  admin.pickFiles = pickFiles;
})();
