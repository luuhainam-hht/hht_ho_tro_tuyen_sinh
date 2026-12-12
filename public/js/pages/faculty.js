(function () {
  'use strict';
  /** Trang Khoa: /khoa.html?ten=<tên khoa> – hồ sơ khoa do Phòng Tuyển sinh/Khoa nhập ở trang quản trị (tab Khoa đào tạo). */
  const name = hht.params().get('ten') || '';
  (async () => {
    if (!name) { location.href = '/nganh.html'; return; }
    try {
      const { faculty: f } = await apiClient.get(`/api/handbook/faculties/${encodeURIComponent(name)}`);
      document.title = `Khoa ${f.name} – Tuyển sinh HHT`;
      $('#fac-name').textContent = `Khoa ${f.name}`;
      $('#fac-lede').textContent = `${f.majors.length} ngành/nghề đang tuyển sinh${f.founded ? ` · Thành lập ${f.founded}` : ''}`;
      if (f.coverUrl) { $('#fac-head').classList.add('page-head--cover'); $('#fac-head').style.setProperty('--cover', `url("${f.coverUrl}")`); }
      $('#faculty').replaceChildren(f.hasContent ? hht.facultyView(f, { heading: false })
        : el('div', {}, el('p', {}, 'Thông tin giới thiệu khoa đang được cập nhật.'), hht.facultyView({ ...f, people: [], gallery: [], coverUrl: null }, { heading: false })),
      el('div', { class: 'btn-row mt-m' }, el('a', { class: 'btn btn--primary', href: '/dang-ky-xet-tuyen.html' }, 'Đăng ký xét tuyển'), el('a', { class: 'btn', href: '/lien-he.html#tu-van' }, 'Tư vấn với cán bộ')));
    } catch (e) {
      $('#fac-name').textContent = 'Không tìm thấy khoa';
      $('#faculty').replaceChildren(el('p', {}, e.message, ' ', el('a', { href: '/nganh.html' }, 'Xem danh sách ngành học')));
    }
  })();
})();
