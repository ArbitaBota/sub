'use strict';
(async function () {
  const NF = window.NFXD;
  const $ = (id) => document.getElementById(id);
  let items = await NF.getItems();
  let filter = 'all';
  const selected = new Set();

  // ---------- 탭 ----------
  function showTab(name) {
    document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.id === 'tab-' + name));
    history.replaceState(null, '', '#' + name);
  }
  document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  if (location.hash && $('tab-' + location.hash.slice(1))) showTab(location.hash.slice(1));

  // ---------- 단어장 ----------
  function watchUrl(it) {
    if (!it.movieId) return null;
    return 'https://www.netflix.com/watch/' + it.movieId + '?t=' + Math.max(0, Math.floor((it.time || 0) - 1));
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s || 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  }

  function visibleItems() {
    const q = $('search').value.trim().toLowerCase();
    const lang = $('langFilter').value;
    return items.filter((it) => (filter === 'all' || it.type === filter) &&
      (!lang || (it.lang || '').split('-')[0] === lang) &&
      (!q || [it.text, it.meaning, it.translation, it.context, it.title, it.reading].some((x) => (x || '').toLowerCase().includes(q))));
  }

  function renderItems() {
    $('cnt-all').textContent = items.length;
    $('cnt-word').textContent = items.filter((x) => x.type === 'word').length;
    $('cnt-sentence').textContent = items.filter((x) => x.type === 'sentence').length;

    const langs = Array.from(new Set(items.map((x) => (x.lang || '').split('-')[0]).filter(Boolean)));
    const lf = $('langFilter');
    const cur = lf.value;
    lf.innerHTML = '<option value="">모든 언어</option>';
    for (const l of langs) {
      const o = document.createElement('option');
      o.value = l; o.textContent = NF.langName(l);
      if (l === cur) o.selected = true;
      lf.appendChild(o);
    }

    const body = $('itemsBody');
    body.innerHTML = '';
    const list = visibleItems();
    $('emptyMsg').hidden = items.length > 0;
    for (const it of list) {
      const tr = document.createElement('tr');
      const c0 = document.createElement('td');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.has(it.id);
      cb.addEventListener('change', () => { cb.checked ? selected.add(it.id) : selected.delete(it.id); });
      c0.appendChild(cb);

      const c1 = document.createElement('td');
      const type = document.createElement('span');
      type.className = 'it-type ' + it.type;
      type.textContent = (it.type === 'word' ? '단어' : '문장') + ' · ' + NF.langName(it.lang);
      c1.appendChild(type);
      const txt = document.createElement('span');
      txt.className = 'it-text';
      txt.textContent = it.text;
      c1.appendChild(txt);
      if (it.reading && it.reading !== it.text) {
        const r = document.createElement('span');
        r.className = 'it-reading';
        r.textContent = '[' + it.reading + ']';
        c1.appendChild(r);
      }
      if (it.type === 'word' && it.context) {
        const cx = document.createElement('div');
        cx.className = 'it-context';
        cx.textContent = it.context;
        c1.appendChild(cx);
      }

      const c2 = document.createElement('td');
      const mean = document.createElement('div');
      mean.className = 'it-meaning';
      mean.contentEditable = 'true';
      mean.title = '클릭해서 직접 고칠 수 있어요';
      mean.textContent = it.type === 'word' ? (it.meaning || '') : (it.translation || '');
      mean.addEventListener('blur', async () => {
        const v = mean.innerText.trim();
        if (it.type === 'word') it.meaning = v; else it.translation = v;
        await NF.setItems(items);
      });
      c2.appendChild(mean);
      if (it.type === 'word' && it.translation) {
        const cx = document.createElement('div');
        cx.className = 'it-context';
        cx.textContent = it.translation;
        c2.appendChild(cx);
      }

      const c3 = document.createElement('td');
      c3.className = 'it-src';
      const url = watchUrl(it);
      if (url) {
        const a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = (it.title || '넷플릭스') + ' ▶ ' + fmtTime(it.time);
        c3.appendChild(a);
      }
      const d = document.createElement('div');
      d.textContent = new Date(it.created).toLocaleDateString();
      c3.appendChild(d);

      const c4 = document.createElement('td');
      const del = document.createElement('button');
      del.className = 'it-del';
      del.textContent = '🗑';
      del.title = '삭제';
      del.addEventListener('click', async () => {
        items = items.filter((x) => x.id !== it.id);
        await NF.setItems(items);
        renderItems();
      });
      c4.appendChild(del);

      tr.append(c0, c1, c2, c3, c4);
      body.appendChild(tr);
    }
  }

  document.querySelectorAll('.filters button').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.filter;
    document.querySelectorAll('.filters button').forEach((x) => x.classList.toggle('active', x === b));
    renderItems();
  }));
  $('search').addEventListener('input', renderItems);
  $('langFilter').addEventListener('change', renderItems);
  $('checkAll').addEventListener('change', (e) => {
    for (const it of visibleItems()) e.target.checked ? selected.add(it.id) : selected.delete(it.id);
    renderItems();
  });
  $('deleteSelected').addEventListener('click', async () => {
    if (!selected.size) return alert('삭제할 항목을 선택해 주세요.');
    if (!confirm(selected.size + '개 항목을 삭제할까요?')) return;
    items = items.filter((x) => !selected.has(x.id));
    selected.clear();
    $('checkAll').checked = false;
    await NF.setItems(items);
    renderItems();
  });

  // ---------- 내보내기 ----------
  function download(name, text, mime) {
    const blob = new Blob([text], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function exportList() {
    const list = selected.size ? items.filter((x) => selected.has(x.id)) : visibleItems();
    if (!list.length) { alert('내보낼 항목이 없어요.'); return null; }
    return list;
  }

  const esc = (s) => (s || '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');

  $('exportAnki').addEventListener('click', () => {
    const list = exportList();
    if (!list) return;
    // 필드: 앞면, 뒷면, 읽기, 예문, 예문 번역, 출처, 태그
    const rows = ['#separator:tab', '#html:true', '#columns:Front\tBack\tReading\tContext\tContextTranslation\tSource\tTags', '#tags column:7'];
    for (const it of list) {
      const back = it.type === 'word' ? it.meaning : it.translation;
      const src = (it.title || 'Netflix') + ' ' + fmtTime(it.time);
      const tags = ['netflix', it.type, (it.lang || '').split('-')[0]].filter(Boolean).join(' ');
      rows.push([esc(it.text), esc(back), esc(it.reading), esc(it.type === 'word' ? it.context : ''),
        esc(it.type === 'word' ? it.translation : ''), esc(src), tags].join('\t'));
    }
    download('dual-sub-study-anki.txt', rows.join('\n'), 'text/plain;charset=utf-8');
  });

  $('exportCsv').addEventListener('click', () => {
    const list = exportList();
    if (!list) return;
    const q = (s) => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const rows = [['종류', '언어', '내용', '읽기', '뜻/번역', '예문', '예문 번역', '작품', '시간', '저장일'].map(q).join(',')];
    for (const it of list) {
      rows.push([it.type === 'word' ? '단어' : '문장', NF.langName(it.lang), it.text, it.reading,
        it.type === 'word' ? it.meaning : it.translation, it.type === 'word' ? it.context : '',
        it.type === 'word' ? it.translation : '', it.title, fmtTime(it.time), new Date(it.created).toLocaleString()].map(q).join(','));
    }
    download('dual-sub-study.csv', '﻿' + rows.join('\r\n'), 'text/csv;charset=utf-8');
  });

  $('exportJson').addEventListener('click', () => {
    download('dual-sub-study-backup.json', JSON.stringify({ version: 1, items }, null, 2), 'application/json');
  });

  $('importJson').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const incoming = Array.isArray(data) ? data : data.items;
      if (!Array.isArray(incoming)) throw new Error('형식이 맞지 않아요');
      const ids = new Set(items.map((x) => x.id));
      let added = 0;
      for (const it of incoming) {
        if (it && it.id && it.text && !ids.has(it.id)) { items.push(it); ids.add(it.id); added++; }
      }
      items.sort((a, b) => (b.created || 0) - (a.created || 0));
      await NF.setItems(items);
      renderItems();
      alert(added + '개 항목을 불러왔어요.');
    } catch (err) {
      alert('불러오기 실패: ' + err.message);
    }
    e.target.value = '';
  });

  // ---------- 복습 ----------
  let deck = [], pos = 0, again = [];
  function startReview() {
    const f = $('reviewFilter').value;
    deck = items.filter((x) => f === 'all' || x.type === f)
      .filter((x) => (x.type === 'word' ? x.meaning : x.translation));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    pos = 0; again = [];
    $('reviewEmpty').hidden = deck.length > 0;
    $('card').hidden = deck.length === 0;
    if (deck.length) showCard();
  }
  function showCard() {
    if (pos >= deck.length) {
      if (again.length) { deck = again; again = []; pos = 0; }
      else {
        $('cardFront').textContent = '🎉 복습 완료!';
        $('cardBack').hidden = true;
        $('cardProgress').textContent = '';
        $('cardShow').hidden = true; $('cardAgain').hidden = true; $('cardGood').hidden = true;
        return;
      }
    }
    const it = deck[pos];
    const fwd = $('reviewDir').value === 'fwd';
    const meaning = it.type === 'word' ? it.meaning : it.translation;
    $('cardProgress').textContent = (pos + 1) + ' / ' + deck.length + (again.length ? ' (다시: ' + again.length + ')' : '');
    $('cardFront').textContent = fwd ? it.text : meaning;
    const back = $('cardBack');
    back.innerHTML = '';
    const main = document.createElement('div');
    main.textContent = (fwd ? meaning : it.text) + (it.reading && it.reading !== it.text ? '  [' + it.reading + ']' : '');
    back.appendChild(main);
    if (it.type === 'word' && it.context) {
      const c = document.createElement('div');
      c.className = 'ctx';
      c.textContent = it.context + (it.translation ? '\n' + it.translation : '');
      back.appendChild(c);
    }
    back.hidden = true;
    $('cardShow').hidden = false; $('cardAgain').hidden = true; $('cardGood').hidden = true;
  }
  function reveal() {
    $('cardBack').hidden = false;
    $('cardShow').hidden = true; $('cardAgain').hidden = false; $('cardGood').hidden = false;
  }
  function answer(ok) {
    if (!ok) again.push(deck[pos]);
    pos++;
    showCard();
  }
  $('reviewStart').addEventListener('click', startReview);
  $('cardShow').addEventListener('click', reveal);
  $('cardAgain').addEventListener('click', () => answer(false));
  $('cardGood').addEventListener('click', () => answer(true));
  document.addEventListener('keydown', (e) => {
    if (!$('tab-review').classList.contains('active') || $('card').hidden) return;
    if (e.target.matches('input, select, textarea, [contenteditable]')) return;
    if (e.code === 'Space') { e.preventDefault(); if (!$('cardShow').hidden) reveal(); }
    else if (e.key === '1' && !$('cardAgain').hidden) answer(false);
    else if (e.key === '2' && !$('cardGood').hidden) answer(true);
  });

  // ---------- 설정 ----------
  let settings = await NF.getSettings();
  NF.renderSettingsForm($('settingsForm'), settings, (patch) => {
    Object.assign(settings, patch);
    NF.setSettings(patch);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[NF.ITEMS_KEY]) {
      items = changes[NF.ITEMS_KEY].newValue || [];
      renderItems();
    }
  });

  renderItems();
})();
