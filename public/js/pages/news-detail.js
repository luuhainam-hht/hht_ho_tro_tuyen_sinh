/** Chi tiết tin: nội dung dựng an toàn từ văn bản (hht.richText), tin liên quan, nút chia sẻ. */
(function () {
  'use strict';
  const slug = hht.params().get('slug');
  async function load() {
    if (!slug) { location.href = '/tin-tuc.html'; return; }
    const { post: p } = await apiClient.get(`/api/news/${encodeURIComponent(slug)}`);
    document.title = `${p.title} – Tuyển sinh HHT`;
    $('#news-title').textContent = p.title;
    $('#news-cat').textContent = p.categoryLabel;
    $('#news-meta').textContent = `Đăng ngày ${hhtNews.date(p.publishedAt)} · ${p.views.toLocaleString('vi-VN')} lượt xem`;
    $('#news-article').replaceChildren(
      p.coverUrl ? el('figure', { class: 'article-cover' }, el('img', { src: p.coverUrl, alt: p.title })) : null,
      p.summary ? el('p', { class: 'lede article-sum' }, p.summary) : null,
      el('div', { class: 'prose article-body' }, hht.richText(p.body)),
      el('div', { class: 'btn-row mt-l' },
        el('button', { class: 'btn btn--sm', type: 'button', 'data-action': 'news-share' }, 'Chép đường dẫn chia sẻ'),
        el('button', { class: 'btn btn--sm btn--tag', type: 'button', 'data-action': 'ask', 'data-question': `Cho tôi biết thêm về: ${p.title}` }, 'Hỏi trợ lý về tin này'),
        el('a', { class: 'btn btn--sm btn--ghost', href: '/tin-tuc.html' }, '← Tất cả tin')));
    if (p.related?.length) $('#news-related').replaceChildren(el('h2', {}, 'Tin liên quan'), el('div', { class: 'news-grid news-grid--compact' }, p.related.map(hhtNews.card)));
  }
  actionDelegate.register({
    async 'news-share'() {
      try { await navigator.clipboard.writeText(location.href); toast('Đã chép đường dẫn', 'ok'); } catch { toast('Không chép được, hãy chép thanh địa chỉ', 'error'); }
    },
  });
  load().catch((e) => { $('#news-title').textContent = 'Không tìm thấy tin'; $('#news-article').replaceChildren(el('p', { class: 'note' }, e.message, ' ', el('a', { href: '/tin-tuc.html' }, 'Xem các tin khác'))); });
})();
