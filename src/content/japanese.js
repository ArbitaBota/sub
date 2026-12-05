/* 일본어: kuromoji 형태소 분석으로 단어 나누기 + 후리가나 */
(function (root) {
  'use strict';

  let tokenizer = null;
  let loading = null;
  const cache = new Map();

  function load() {
    if (tokenizer) return Promise.resolve(tokenizer);
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      if (typeof root.kuromoji === 'undefined') { reject(new Error('kuromoji 없음')); return; }
      root.kuromoji.builder({ dicPath: chrome.runtime.getURL('lib/kuromoji/dict/') }).build((err, t) => {
        if (err) { loading = null; reject(err); return; }
        tokenizer = t;
        resolve(t);
      });
    });
    return loading;
  }

  const KANJI = /[㐀-鿿豈-﫿々〆ヵヶ]/;

  function kataToHira(s) {
    return s.replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  }

  /**
   * 표면형과 읽기를 맞춰 한자 부분에만 후리가나를 붙입니다.
   * 예: 食べる / たべる → [{t:'食', r:'た'}, {t:'べる'}]
   */
  function alignFurigana(surface, readingHira) {
    if (!KANJI.test(surface) || !readingHira) return [{ t: surface }];
    const sh = kataToHira(surface);
    // 앞뒤의 같은 가나는 떼어냅니다
    let pre = 0;
    while (pre < surface.length && pre < readingHira.length && !KANJI.test(surface[pre]) && sh[pre] === readingHira[pre]) pre++;
    let suf = 0;
    while (suf < surface.length - pre && suf < readingHira.length - pre &&
      !KANJI.test(surface[surface.length - 1 - suf]) &&
      sh[surface.length - 1 - suf] === readingHira[readingHira.length - 1 - suf]) suf++;
    const parts = [];
    if (pre) parts.push({ t: surface.slice(0, pre) });
    const midS = surface.slice(pre, surface.length - suf);
    const midR = readingHira.slice(pre, readingHira.length - suf);
    // 가운데에 가나가 끼어 있으면(例: 引き出し) 나눠서 맞춰봅니다
    const segs = midS.match(/[㐀-鿿豈-﫿々〆ヵヶ]+|[^㐀-鿿豈-﫿々〆ヵヶ]+/g) || [];
    let ok = false;
    if (segs.length > 1) {
      const re = new RegExp('^' + segs.map((s) => KANJI.test(s) ? '(.+?)' : '(' + kataToHira(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')').join('') + '$');
      const m = midR.match(re);
      if (m) {
        segs.forEach((s, i) => parts.push(KANJI.test(s) ? { t: s, r: m[i + 1] } : { t: s }));
        ok = true;
      }
    }
    if (!ok) parts.push(midR && midR !== kataToHira(midS) ? { t: midS, r: midR } : { t: midS });
    if (suf) parts.push({ t: surface.slice(surface.length - suf) });
    return parts;
  }

  /**
   * 문장을 토큰으로 나눕니다. kuromoji가 아직 준비되지 않았으면 Intl.Segmenter를 씁니다.
   * 반환: [{surface, base, reading(히라가나), pos, word: bool, furi: [{t, r}]}]
   */
  function tokenize(text) {
    if (tokenizer) {
      const key = 'k:' + text;
      if (cache.has(key)) return cache.get(key);
      const out = tokenizer.tokenize(text).map((tk) => {
        const reading = tk.reading && tk.reading !== '*' ? kataToHira(tk.reading) : '';
        const isWord = !/記号/.test(tk.pos) && /\S/.test(tk.surface_form);
        return {
          surface: tk.surface_form,
          base: tk.basic_form && tk.basic_form !== '*' ? tk.basic_form : tk.surface_form,
          reading,
          pos: tk.pos,
          word: isWord,
          furi: alignFurigana(tk.surface_form, reading)
        };
      });
      if (cache.size > 3000) cache.clear();
      cache.set(key, out);
      return out;
    }
    return segmentGeneric(text, 'ja');
  }

  function segmentGeneric(text, lang) {
    const out = [];
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      let seg;
      try { seg = new Intl.Segmenter(lang || undefined, { granularity: 'word' }); } catch (e) { seg = new Intl.Segmenter(undefined, { granularity: 'word' }); }
      for (const s of seg.segment(text)) {
        out.push({ surface: s.segment, base: s.segment, reading: '', pos: '', word: !!s.isWordLike, furi: [{ t: s.segment }] });
      }
    } else {
      for (const part of text.split(/(\s+|[.,!?;:"“”()\[\]]+)/)) {
        if (part) out.push({ surface: part, base: part, reading: '', pos: '', word: /\w/.test(part), furi: [{ t: part }] });
      }
    }
    return out;
  }

  root.NFXDJapanese = {
    load, tokenize, segmentGeneric, alignFurigana, kataToHira,
    isReady: () => !!tokenizer
  };
})(typeof self !== 'undefined' ? self : this);
