/* 단어 사전 팝업 */
(function (root) {
  'use strict';

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: '응답 없음' });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e.message || e) });
      }
    });
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function naverUrl(word, lang) {
    const base = lang === 'ja' ? 'https://ja.dict.naver.com/#/search?query=' :
      lang === 'en' ? 'https://en.dict.naver.com/#/search?query=' :
      lang && lang.startsWith('zh') ? 'https://zh.dict.naver.com/#/search?query=' : null;
    return base ? base + encodeURIComponent(word) : null;
  }

  function googleUrl(word, lang, to) {
    return 'https://translate.google.com/?sl=' + encodeURIComponent((lang || 'auto').split('-')[0]) +
      '&tl=' + encodeURIComponent(to || 'ko') + '&text=' + encodeURIComponent(word) + '&op=translate';
  }

  /**
   * 사전 패널을 채웁니다.
   * opts: {panel, word, base, reading, lang, nativeLang, onSave(info), onClose}
   */
  async function show(opts) {
    const { panel, lang } = opts;
    const nativeLang = opts.nativeLang || 'ko';
    const lookup = (opts.base || opts.word).trim();
    panel.innerHTML = '';
    panel.classList.add('nfxd-open');

    const head = el('div', 'nfxd-dict-head');
    const title = el('div', 'nfxd-dict-word', lookup);
    head.appendChild(title);
    if (opts.reading && opts.reading !== lookup) head.appendChild(el('div', 'nfxd-dict-reading', opts.reading));
    const close = el('button', 'nfxd-dict-close', '×');
    close.title = '닫기 (Esc)';
    close.addEventListener('click', () => opts.onClose && opts.onClose());
    head.appendChild(close);
    panel.appendChild(head);

    if (opts.base && opts.word && opts.base !== opts.word) {
      panel.appendChild(el('div', 'nfxd-dict-sub', '문장 속 형태: ' + opts.word));
    }

    const trBox = el('div', 'nfxd-dict-section');
    trBox.appendChild(el('div', 'nfxd-dict-loading', '뜻 찾는 중…'));
    panel.appendChild(trBox);
    const defBox = el('div', 'nfxd-dict-section nfxd-dict-defs');
    panel.appendChild(defBox);

    const actions = el('div', 'nfxd-dict-actions');
    const saveBtn = el('button', 'nfxd-btn nfxd-btn-primary', '☆ 단어장에 저장');
    actions.appendChild(saveBtn);
    const nv = naverUrl(lookup, lang);
    if (nv) {
      const a = el('a', 'nfxd-btn', '네이버 사전');
      a.href = nv; a.target = '_blank'; a.rel = 'noopener';
      actions.appendChild(a);
    }
    const g = el('a', 'nfxd-btn', '구글 번역');
    g.href = googleUrl(lookup, lang, nativeLang); g.target = '_blank'; g.rel = 'noopener';
    actions.appendChild(g);
    panel.appendChild(actions);

    let meaningSummary = '';
    let readingFound = opts.reading || '';
    saveBtn.addEventListener('click', async () => {
      const r = await opts.onSave({ text: lookup, surface: opts.word, reading: readingFound, meaning: meaningSummary });
      saveBtn.textContent = r && r.added === false ? '★ 이미 저장됨' : '★ 저장됨';
      saveBtn.disabled = true;
    });

    const token = (panel.__nfxdToken = {});
    const [tr, dict] = await Promise.all([
      send({ type: 'translate', text: lookup, from: lang, to: nativeLang }),
      lang === 'en' ? send({ type: 'dictEn', word: lookup }) :
      lang === 'ja' ? send({ type: 'dictJa', word: lookup }) : Promise.resolve(null)
    ]);
    if (panel.__nfxdToken !== token) return; // 다른 단어를 눌렀음

    trBox.innerHTML = '';
    if (tr && tr.ok) {
      const r = tr.result;
      if (r.dict && r.dict.length) {
        const parts = [];
        for (const d of r.dict) {
          const row = el('div', 'nfxd-dict-tr');
          if (d.pos) row.appendChild(el('span', 'nfxd-dict-pos', d.pos));
          row.appendChild(el('span', null, d.terms.join(', ')));
          trBox.appendChild(row);
          parts.push(d.terms.slice(0, 3).join(', '));
        }
        meaningSummary = parts.slice(0, 2).join(' / ');
      } else {
        trBox.appendChild(el('div', 'nfxd-dict-tr nfxd-dict-tr-main', r.text));
        meaningSummary = r.text;
      }
    } else {
      trBox.appendChild(el('div', 'nfxd-dict-error', '번역을 가져오지 못했습니다' + (tr && tr.error ? ': ' + tr.error : '')));
    }

    if (dict && dict.ok) {
      const entries = dict.result.entries || [];
      if (lang === 'en') {
        if (entries[0] && entries[0].phonetic) {
          const ph = el('div', 'nfxd-dict-phonetic', entries[0].phonetic);
          if (entries[0].audio) {
            const play = el('button', 'nfxd-btn nfxd-btn-small', '🔊');
            play.addEventListener('click', () => { new Audio(entries[0].audio).play().catch(() => {}); });
            ph.appendChild(play);
          }
          defBox.appendChild(ph);
        }
        for (const e of entries.slice(0, 4)) {
          const box = el('div', 'nfxd-dict-entry');
          box.appendChild(el('span', 'nfxd-dict-pos', e.pos));
          const ol = el('ol');
          for (const d of e.defs) {
            const li = el('li', null, d.def);
            if (d.example) li.appendChild(el('div', 'nfxd-dict-example', '“' + d.example + '”'));
            ol.appendChild(li);
          }
          box.appendChild(ol);
          defBox.appendChild(box);
        }
      } else if (lang === 'ja') {
        for (const e of entries) {
          const box = el('div', 'nfxd-dict-entry');
          const h = el('div', 'nfxd-dict-ja-head');
          h.appendChild(el('b', null, e.word));
          if (e.reading && e.reading !== e.word) h.appendChild(el('span', 'nfxd-dict-reading', ' 【' + e.reading + '】'));
          if (e.jlpt) h.appendChild(el('span', 'nfxd-dict-tag', e.jlpt));
          box.appendChild(h);
          if (!readingFound && e.reading) readingFound = e.reading;
          const ol = el('ol');
          for (const s of e.senses) {
            const li = el('li', null, s.defs);
            if (s.pos) li.prepend(el('span', 'nfxd-dict-pos', s.pos));
            ol.appendChild(li);
          }
          box.appendChild(ol);
          defBox.appendChild(box);
        }
      }
      if (!entries.length) defBox.appendChild(el('div', 'nfxd-dict-sub', '사전에 결과가 없습니다.'));
    } else if (dict && !dict.ok) {
      defBox.appendChild(el('div', 'nfxd-dict-error', '사전 검색 실패: ' + (dict.error || '')));
    }
  }

  root.NFXDDict = { show, send };
})(typeof self !== 'undefined' ? self : this);
