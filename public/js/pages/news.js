/** Trang Tin tức: chuyên mục dạng tab, tìm kiếm, phân trang. */
(function () {
  'use strict';
  const state = { category: hht.params().get('category') || '', q: hht.params().get('q') || '', page: Number(hht.params().get('page')) || 1 };
  let categories = null;

  function renderCats() {
    const all = [['', 'Tất cả'], ...Object.entries(categories)];
    $('#news-cats').replaceChildren(...all.map(([k, label]) => el('button', { type: 'button', role: 'tab', class: 'tab', 'aria-selected': String(k === state.category), 'data-action': 'news-cat', 'data-value': k }, label)));
  }

  async function load() {
    const q = new URLSearchParams(Object.entries({ category: state.category, q: state.q, page: state.page > 1 ? state.page : '' }).filter(([, v]) => v));
    history.replaceState(null, '', `${location.pathname}${q.toString() ? `?${q}` : ''}`);
    const r = await apiClient.get(`/api/news?${q}`);
    if (!categories) { categories = r.categories; }
    renderCats();
    $('#news-list').replaceChildren(...(r.items.length ? r.items.map(hhtNews.card)
      : [el('p', { class: 'note' }, state.q || state.category ? 'Không có tin phù hợp. Thử bỏ bớt điều kiện tìm.' : 'Chưa có tin tức nào. Mời bạn quay lại sau.')]));
    const pages = Math.ceil(r.total / r.pageSize);
    $('#news-pager').replaceChildren(...(pages > 1 ? [...Array(pages).keys()].map((i) => el('button', {
      type: 'button', class: `btn btn--sm ${i + 1 === r.page ? 'btn--primary' : ''}`, 'aria-current': i + 1 === r.page ? 'page' : null, 'data-action': 'news-page', 'data-value': String(i + 1),
    }, String(i + 1))) : []));
  }

  $('#news-q').value = state.q;
  actionDelegate.register({
    'news-cat'(b) { state.category = b.dataset.value; state.page = 1; load().catch((e) => toast(e.message, 'error')); },
    'news-page'(b) { state.page = Number(b.dataset.value); load().then(() => $('#news-list').scrollIntoView({ behavior: 'smooth' })).catch((e) => toast(e.message, 'error')); },
    'news-search'(form) { state.q = form.q.value.trim(); state.page = 1; load().catch((e) => toast(e.message, 'error')); },
  });
  load().catch((e) => $('#news-list').replaceChildren(el('p', { class: 'note note--stop' }, e.message)));
})();
