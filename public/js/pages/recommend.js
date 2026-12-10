(function () {
  'use strict';
  const { LEVEL_SHORT } = hht;
  const root = $('#recommend');
  const SCALE = ['Không đúng', 'Ít đúng', 'Phân vân', 'Khá đúng', 'Rất đúng'];
  const PART_LABEL = { riasec: 'Sở thích nghề', subject: 'Môn thế mạnh', preference: 'Mong muốn' };

  const likert = (name, text, labels = SCALE) => el('div', { class: 'likert', role: 'radiogroup', 'aria-label': text },
    el('span', {}, text),
    el('div', { class: 'likert-scale' }, labels.map((l, i) => el('label', {}, el('input', { type: 'radio', name, value: String(i + 1) }), el('strong', {}, String(i + 1)), l))));

  function renderForm(q) {
    root.replaceChildren(el('form', { class: 'form', 'data-action': 'submit-quiz' },
      el('fieldset', {}, el('legend', {}, 'Trình độ hiện tại của em'),
        el('div', { class: 'choice-grid' }, Object.entries(q.education).map(([k, v]) => el('label', { class: 'choice' }, el('span', { class: 'check' }, el('input', { type: 'radio', name: 'education', value: k, required: true }), v.label))))),
      el('h2', { class: 'mt-l' }, 'Sở thích của em'),
      el('p', { class: 'muted small' }, 'Chọn mức độ đúng với em: 1 là không đúng, 5 là rất đúng.'),
      q.riasecItems.map((i) => likert(`r_${i.id}`, i.text)),
      el('h2', { class: 'mt-l' }, 'Em học tốt môn nào?'),
      el('p', { class: 'muted small' }, 'Tự đánh giá, bỏ qua môn em không chắc: 1 là yếu, 5 là rất tốt.'),
      Object.entries(q.subjects).map(([k, v]) => likert(`s_${k}`, v, ['Yếu', 'Trung bình', 'Khá', 'Tốt', 'Rất tốt'])),
      el('h2', { class: 'mt-l' }, 'Mong muốn'),
      el('div', { class: 'form-grid' },
        el('label', {}, 'Hệ đào tạo muốn học', el('select', { name: 'desiredLevel' }, el('option', { value: 'ANY' }, 'Hệ nào cũng được'), Object.entries(q.levels).map(([k, v]) => el('option', { value: k }, v)))),
        el('label', {}, 'Môi trường làm việc thích nhất', el('select', { name: 'workStyle' }, el('option', { value: '' }, 'Chưa rõ'), Object.entries(q.workStyles).map(([k, v]) => el('option', { value: k }, v))))),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'wantsTuitionSupport' }), el('span', {}, 'Em ưu tiên ngành có hỗ trợ học phí')),
      el('label', { class: 'check' }, el('input', { type: 'checkbox', name: 'wantsAbroad' }), el('span', {}, 'Em muốn học ngoại ngữ hoặc làm việc ở nước ngoài')),
      el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--tag' }, 'Xem ngành phù hợp'))));
  }

  function renderResult(r) {
    root.replaceChildren(
      el('h2', {}, 'Nhóm sở thích của em'),
      el('div', { class: 'riasec' }, Object.entries(r.riasec).map(([k, v]) => el('div', {}, el('strong', {}, String(v)), r.riasecLabels[k]))),
      el('h2', { class: 'mt-l' }, `${r.results.length} ngành phù hợp nhất`),
      r.explanation ? el('p', { class: 'lede' }, r.explanation) : null,
      r.results.length ? r.results.map((x, i) => el('article', { class: 'result' },
        el('div', { class: 'result-rank' }, String(i + 1)),
        el('div', {},
          el('h3', {}, el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(x.majorCode)}` }, x.name)),
          el('p', { class: 'small muted mb-0' }, `Khoa ${x.faculty} · Hệ phù hợp: ${x.levels.map((l) => LEVEL_SHORT[l]).join(', ')} · Điểm phù hợp ${x.score}/100`),
          el('div', { class: 'bars' }, Object.entries(x.parts).map(([k, v]) => {
            const fill = el('span');
            fill.style.width = `${v}%`;
            return el('div', { class: 'bar' }, el('span', {}, PART_LABEL[k]), el('span', { class: 'bar-track' }, fill), el('span', {}, `${v}%`));
          })),
          el('ul', { class: 'small' }, x.reasons.map((t) => el('li', {}, t))),
          el('div', { class: 'btn-row' },
            el('button', { class: 'btn btn--sm', 'data-action': 'ask', 'data-question': `Ngành ${x.name} học những gì, ra trường làm gì?`, 'data-major': x.majorCode }, 'Hỏi thêm về ngành này'),
            el('a', { class: 'btn btn--sm btn--ghost', href: `/ho-so.html` }, 'Chuẩn bị hồ sơ')))))
        : el('p', { class: 'note' }, 'Chưa tìm được ngành phù hợp với lựa chọn hệ đào tạo. Thử chọn "Hệ nào cũng được".'),
      el('p', { class: 'note small mt-m' }, 'Kết quả mang tính tham khảo, tính theo mô hình sở thích nghề nghiệp Holland (RIASEC). Hồ sơ nghề của từng ngành đang được cán bộ tư vấn hoàn thiện; hãy trao đổi thêm với thầy cô trước khi quyết định.'),
      el('div', { class: 'btn-row mt-m' }, el('button', { class: 'btn', 'data-action': 'restart' }, 'Làm lại')));
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let questionnaire;
  actionDelegate.register({
    async 'submit-quiz'(form) {
      const fd = new FormData(form);
      const answers = { education: fd.get('education'), riasec: {}, subjects: {}, preferences: {} };
      for (const i of questionnaire.riasecItems) {
        const v = fd.get(`r_${i.id}`);
        if (!v) { toast('Em hãy trả lời đủ 18 câu về sở thích nhé.', 'error'); form.querySelector(`[name="r_${i.id}"]`).focus(); return; }
        answers.riasec[i.id] = Number(v);
      }
      for (const k of Object.keys(questionnaire.subjects)) if (fd.get(`s_${k}`)) answers.subjects[k] = Number(fd.get(`s_${k}`));
      answers.preferences = { desiredLevel: fd.get('desiredLevel'), workStyle: fd.get('workStyle') || undefined, wantsTuitionSupport: fd.get('wantsTuitionSupport') === 'on', wantsAbroad: fd.get('wantsAbroad') === 'on' };
      try { renderResult(await apiClient.post('/api/recommend', { answers })); } catch (e) { toast(e.message, 'error'); }
    },
    restart: () => renderForm(questionnaire),
  });
  // Bài trắc nghiệm Holland 18 câu cũ: vẫn dùng được qua ?mode=holland (liên kết cuối khảo sát).
  if (hht.params().get('mode') === 'holland') {
    apiClient.get('/api/recommend/questionnaire').then((q) => { questionnaire = q; renderForm(q); }).catch((e) => toast(e.message, 'error'));
    return;
  }

  // =====================================================================
  // Khảo sát 2 tầng (mặc định): Tầng 1 định hướng ngành -> Tầng 2 tư vấn chốt ngành
  // =====================================================================
  let survey = null;
  const answers = {};
  const PART2 = { interest: 'Lĩnh vực quan tâm', subject: 'Môn thế mạnh', work: 'Kiểu công việc', priority: 'Yếu tố ưu tiên', fit: 'Mong muốn khi chốt ngành' };

  function question(q, idx) {
    const name = `q_${q.id}`;
    let opts = q.options;
    if (q.id === 'level' && answers.education) opts = opts.filter((o) => !o.educationLevels || o.educationLevels.includes(answers.education));
    const control = q.type === 'multi'
      ? el('div', { class: 'opt-chips' }, opts.map((o) => el('label', { class: 'opt-chip' }, el('input', { type: 'checkbox', name, value: o.value }), el('span', {}, o.label, o.count ? el('small', {}, ` · ${o.count} ngành`) : null))))
      : el('div', { class: 'opt-cards' }, opts.map((o) => el('label', { class: 'opt-card' }, el('input', { type: 'radio', name, value: o.value, required: Boolean(q.required) }), el('span', {}, o.label))));
    return el('fieldset', { class: 'survey-q', 'data-q': q.id },
      el('legend', {}, el('span', { class: 'q-no' }, String(idx + 1)), q.text, q.required ? el('span', { class: 'req' }, ' *') : null),
      q.hint ? el('p', { class: 'hint' }, q.hint) : null, control,
      q.allowText ? el('label', { class: 'mt-s' }, 'Câu hỏi khác của em (trợ lý trả lời ngay)', el('textarea', { name: 'question', rows: '2', maxlength: '500', placeholder: 'Ví dụ: Học ngành này có phải đi thực tập ở doanh nghiệp không?' })) : null);
  }

  function collect(form, tier) {
    const fd = new FormData(form);
    for (const q of survey[tier].questions) {
      const vals = fd.getAll(`q_${q.id}`).map(String);
      answers[q.id] = q.type === 'multi' ? vals : (vals[0] || null);
    }
    if (tier === 'tier2') answers.question = String(fd.get('question') || '').trim();
  }

  function steps(active) {
    return el('ol', { class: 'survey-steps' }, [survey.tier1.title, survey.tier2.title, 'Kết quả'].map((t, i) => el('li', { class: i === active ? 'is-on' : i < active ? 'is-done' : '' }, t)));
  }

  function renderTier1() {
    root.replaceChildren(steps(0),
      el('form', { class: 'form survey', 'data-action': 'survey-1' },
        el('h2', {}, survey.tier1.title), survey.tier1.intro ? el('p', { class: 'muted' }, survey.tier1.intro) : null,
        survey.tier1.questions.map(question),
        el('div', { class: 'btn-row' }, el('button', { type: 'submit', class: 'btn btn--tag' }, 'Xem nhóm ngành phù hợp →'))),
      el('p', { class: 'small muted mt-m' }, 'Muốn kết quả theo tính cách nghề nghiệp? ', el('a', { href: '?mode=holland' }, 'Làm trắc nghiệm sở thích Holland 18 câu')));
    // khôi phục câu trả lời khi quay lại
    for (const [k, v] of Object.entries(answers)) for (const x of [].concat(v || [])) { const i = root.querySelector(`[name="q_${k}"][value="${CSS.escape(x)}"]`); if (i) i.checked = true; }
  }

  const bars = (parts) => el('div', { class: 'bars' }, Object.entries(parts).map(([k, v]) => {
    const fill = el('span'); fill.style.width = `${v}%`;
    return el('div', { class: 'bar' }, el('span', {}, PART2[k] || k), el('span', { class: 'bar-track' }, fill), el('span', {}, `${v}%`));
  }));

  function resultCard(x, i, { final = false } = {}) {
    const topics = final ? (answers.consultTopics || []) : [];
    return el('article', { class: `result${x.coverUrl ? ' result--img' : ''}` },
      x.coverUrl ? el('img', { class: 'result-img', src: x.coverUrl, alt: '', loading: 'lazy' }) : el('div', { class: 'result-rank' }, String(i + 1)),
      el('div', {},
        el('h3', {}, el('a', { href: `/nganh-chi-tiet.html?code=${encodeURIComponent(x.majorCode)}` }, x.name)),
        el('p', { class: 'small muted mb-0' }, `Khoa ${x.faculty} · Hệ phù hợp: ${x.levels.map((l) => LEVEL_SHORT[l] || l).join(', ')} · Mức phù hợp ${x.score}/100`),
        x.description ? el('p', { class: 'small mb-0 mt-xs' }, x.description) : null,
        bars(x.parts),
        el('ul', { class: 'small' }, x.reasons.map((t) => el('li', {}, t))),
        final && x.careers?.length ? el('p', { class: 'small' }, el('strong', {}, 'Ra trường làm: '), x.careers.slice(0, 4).join('; ')) : null,
        topics.length ? el('div', { class: 'topic-asks' }, el('span', { class: 'small' }, 'Hỏi trợ lý ngay: '),
          topics.map((t) => {
            const label = survey.tier2.questions.find((q) => q.id === 'consultTopics')?.options.find((o) => o.value === t)?.label || t;
            const qtext = (survey.topicQuestions[t] || `Tư vấn thêm về ${label.toLowerCase()} ngành {major}`).replace(/\{major\}/g, x.name);
            return el('button', { class: 'chip', type: 'button', 'data-action': 'ask', 'data-question': qtext, 'data-major': x.majorCode }, label);
          })) : null,
        el('div', { class: 'btn-row' },
          el('a', { class: 'btn btn--sm', href: `/nganh-chi-tiet.html?code=${encodeURIComponent(x.majorCode)}` }, 'Chi tiết ngành'),
          el('a', { class: 'btn btn--sm', href: `/lo-trinh.html?major=${encodeURIComponent(x.majorCode)}&education=${answers.education}` }, 'Xem lộ trình học'),
          final ? el('a', { class: 'btn btn--sm btn--ghost', href: `/lien-he.html?major=${encodeURIComponent(x.majorCode)}#tu-van` }, 'Nhờ cán bộ tư vấn') : null)));
  }

  function renderTier1Result(r) {
    root.replaceChildren(steps(1),
      el('h2', {}, `${r.results.length} ngành phù hợp với định hướng của em`),
      r.results.length ? el('div', { class: 'results-compact' }, r.results.map((x, i) => resultCard(x, i))) : el('p', { class: 'note' }, 'Chưa tìm được ngành phù hợp. Em thử chọn thêm lĩnh vực hoặc bỏ bớt điều kiện.'),
      el('form', { class: 'form survey mt-l', 'data-action': 'survey-2' },
        el('h2', {}, survey.tier2.title), survey.tier2.intro ? el('p', { class: 'muted' }, survey.tier2.intro) : null,
        survey.tier2.questions.map(question),
        el('div', { class: 'btn-row' }, el('button', { type: 'button', class: 'btn', 'data-action': 'survey-back' }, '← Sửa tầng 1'), el('button', { type: 'submit', class: 'btn btn--tag' }, 'Chốt ngành phù hợp nhất →'))));
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderFinal(r) {
    root.replaceChildren(steps(2),
      el('h2', {}, r.results.length ? `Ngành gợi ý cho em` : 'Chưa có ngành phù hợp'),
      r.explanation ? el('p', { class: 'lede' }, r.explanation) : null,
      r.results.length ? r.results.map((x, i) => resultCard(x, i, { final: true }))
        : el('p', { class: 'note' }, 'Không có ngành nào tuyển hệ em chọn trong nhóm ngành phù hợp. Em chọn "Chưa rõ, hệ nào phù hợp cũng được" hoặc đổi hệ nhé.'),
      answers.question ? el('div', { class: 'panel mt-m' }, el('p', { class: 'mb-0' }, el('strong', {}, 'Câu hỏi của em: '), answers.question),
        el('button', { class: 'btn btn--sm btn--tag mt-s', type: 'button', 'data-action': 'ask', 'data-question': answers.question, 'data-major': r.results[0]?.majorCode || '' }, 'Xem trợ lý trả lời')) : null,
      el('p', { class: 'note small mt-m' }, 'Kết quả mang tính tham khảo, tính từ câu trả lời khảo sát và dữ liệu tuyển sinh của Nhà trường. Em nên trao đổi thêm với thầy cô tư vấn trước khi quyết định.'),
      el('div', { class: 'btn-row mt-m' }, el('button', { class: 'btn', 'data-action': 'survey-back2' }, '← Sửa câu trả lời tầng 2'), el('button', { class: 'btn btn--ghost', 'data-action': 'survey-restart' }, 'Làm lại từ đầu')));
    if (answers.question) setTimeout(() => openChat({ question: answers.question, majorCode: r.results[0]?.majorCode || '' }), 600);
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  let lastTier1 = null;
  async function submit(stage) {
    const payload = { stage, answers: { ...answers } };
    return apiClient.post('/api/recommend/survey', payload);
  }
  actionDelegate.register({
    async 'survey-1'(form) {
      collect(form, 'tier1');
      if (!answers.education) { toast('Em cho biết đã tốt nghiệp lớp 9 hay lớp 12 nhé', 'error'); form.querySelector('[name="q_education"]')?.focus(); return; }
      try { lastTier1 = await submit(1); renderTier1Result(lastTier1); } catch (e) { toast(e.message, 'error'); }
    },
    async 'survey-2'(form) {
      collect(form, 'tier2');
      try { renderFinal(await submit(2)); } catch (e) { toast(e.message, 'error'); }
    },
    'survey-back': () => renderTier1(),
    'survey-back2': () => { if (lastTier1) { renderTier1Result(lastTier1); for (const [k, v] of Object.entries(answers)) for (const x of [].concat(v || [])) { const i = root.querySelector(`[name="q_${k}"][value="${CSS.escape(x)}"]`); if (i) i.checked = true; } } },
    'survey-restart': () => { for (const k of Object.keys(answers)) delete answers[k]; renderTier1(); },
  });
  apiClient.get('/api/recommend/survey').then((q) => { survey = q; renderTier1(); }).catch((e) => toast(e.message, 'error'));
})();
