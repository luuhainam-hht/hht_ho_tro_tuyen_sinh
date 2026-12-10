/** Dùng chung trang chủ / Tin tức: thẻ tin (ảnh bìa, chuyên mục, ngày, tóm tắt). */
(function () {
  'use strict';
  const date = (iso) => (iso ? new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(iso)) : '');
  function card(n) {
    const href = `/tin-tuc-chi-tiet.html?slug=${encodeURIComponent(n.slug)}`;
    return el('article', { class: `news-card${n.isPinned ? ' news-card--pinned' : ''}` },
      el('a', { class: 'news-cover', href, tabindex: '-1', 'aria-hidden': 'true' },
        n.coverUrl ? el('img', { src: n.coverUrl, alt: '', loading: 'lazy', decoding: 'async' }) : el('span', { class: 'news-cover-ph' }, n.categoryLabel)),
      el('div', { class: 'news-body' },
        el('p', { class: 'news-meta' }, el('span', { class: 'tag tag--sm' }, n.categoryLabel), n.isPinned ? el('span', { class: 'badge badge--wait' }, 'Ghim') : null, el('time', { datetime: n.publishedAt }, date(n.publishedAt))),
        el('h3', { class: 'news-title' }, el('a', { href }, n.title)),
        n.summary ? el('p', { class: 'news-sum' }, n.summary) : null));
  }
  window.hhtNews = { card, date };
})();
