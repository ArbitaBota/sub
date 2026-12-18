/* 이중자막 스터디: 화면 표시, 문장 이동, 반복, 자동 정지, 대본, 단어장 */
(function () {
  'use strict';
  if (window.__nfxdMain) return;
  window.__nfxdMain = true;

  const P = window.NFXDParsers;
  const JA = window.NFXDJapanese;
  const DICT = window.NFXDDict;
  const NF = window.NFXD;

  const FROM_PAGE = 'nfxd-page';
  const FROM_CS = 'nfxd-cs';
  const TEXT_FORMATS = ['webvtt-lssdh-ios8', 'dfxp-ls-sdh', 'imsc1.1'];
  const END_EPS = 0.06;

  // ---------------- 상태 ----------------
  let S = Object.assign({}, NF.DEFAULTS);
  let movieId = null;
  const tracksByMovie = new Map();
  let lastManifestId = null;   // 가장 최근에 받은 자막 목록의 작품 번호
  let fallbackId = null;       // 주소창 번호로 못 찾았을 때 이 화면에서 대신 쓰는 번호
  let manifestCount = 0;
  let routeStart = 0;
  let lastManifestAt = 0;
  const FALLBACK_QUIET_MS = 3000; // 이 시간 동안 새 목록이 안 오면 그때 대체 번호를 씁니다
  const titles = new Map();
  let lines = [blankLine(), blankLine(), blankLine()];
  let navLine = -1;
  let timeOffset = 0;
  let renderVersion = 0;
  const mtCache = new Map(); // `${lang}|${text}` -> 번역 or null(진행 중)

  let watchIdx = -1;
  let autoPausedIdx = -1;
  let loopOn = false;
  let loopIdx = -1;
  let loopPlays = 1;
  let loopDoneIdx = -1;
  let guard = null; // {target, until}
  let lastT = 0;
  let lastDisplayKey = '';
  let displayIdx = -1;
  let hoverPaused = false;
  let dictOpen = false;
  let sidebarOpen = false;
  let sidebarActive = -1;
  let sidebarUserScroll = 0;
  let lastMouse = 0;
  let pausedByUs = false;

  function blankLine() {
    return { lang: '', key: '', status: 'none', cues: [], raw: null, fmt: '', label: '', trackKind: '' };
  }

  // ---------------- 유틸 ----------------
  function postPage(type, payload) {
    window.postMessage(Object.assign({ source: FROM_CS, type }, payload || {}), '*');
  }

  function getVideo() {
    const vids = document.querySelectorAll('video');
    for (const v of vids) if (v.readyState > 0 || vids.length === 1) return v;
    return vids[0] || null;
  }

  function now() {
    const v = getVideo();
    return v ? v.currentTime + timeOffset : 0;
  }

  function isWatchPage() {
    return /^\/watch\/\d+/.test(location.pathname);
  }

  function currentMovieId() {
    const m = location.pathname.match(/^\/watch\/(\d+)/);
    return m ? m[1] : null;
  }

  function fmtTime(s) {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(sec).padStart(2, '0');
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function sameLang(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    return a.split('-')[0].toLowerCase() === b.split('-')[0].toLowerCase();
  }

  function findLastStarted(cues, t) {
    let lo = 0, hi = cues.length - 1, ans = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (cues[m].start <= t) { ans = m; lo = m + 1; } else hi = m - 1;
    }
    return ans;
  }

  function findActive(cues, t) {
    const ls = findLastStarted(cues, t);
    for (let i = ls; i >= 0 && i > ls - 5; i--) if (cues[i].end > t) return i;
    return -1;
  }

  function overlapping(cues, s, e) {
    const out = [];
    const last = findLastStarted(cues, e - 0.01);
    for (let i = last; i >= 0; i--) {
      const c = cues[i];
      if (c.start < s - 20) break;
      const ov = Math.min(e, c.end) - Math.max(s, c.start);
      if (ov > 0 && ov >= 0.25 * Math.min(e - s, c.end - c.start)) out.push(c);
    }
    return out.reverse();
  }

  // ---------------- 페이지 브리지 ----------------
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== FROM_PAGE) return;
    if (d.type === 'hello') {
      manifestCount = Math.max(manifestCount, d.manifestCount || 0);
    } else if (d.type === 'tracks') {
      const id = String(d.movieId);
      tracksByMovie.set(id, d.tracks || []);
      if (d.manifestCount) manifestCount = Math.max(manifestCount, d.manifestCount);
      if (d.tracks && d.tracks.length) {
        lastManifestId = id;
        lastManifestAt = performance.now();
        const exact = movieId && tracksByMovie.get(movieId);
        if (movieId && id !== movieId && !(exact && exact.length)) {
          // 주소창 번호와 다른 목록: 미리보기용일 수 있어서 바로 쓰지 않고 잠시 기다립니다.
          // 작품을 연 직후라면 앞서 고른 대체 번호도 다시 정합니다.
          if (fallbackId && fallbackId !== id && performance.now() - routeStart < 20000) fallbackId = null;
          setTimeout(loadLines, FALLBACK_QUIET_MS + 100);
        }
      }
      if (movieId && (id === movieId || id === fallbackId)) loadLines();
    } else if (d.type === 'timeSync') {
      timeOffset = Math.abs(d.offset) > 0.25 && Math.abs(d.offset) < 36000 ? d.offset : 0;
    }
  });

  function seekTo(sec) {
    guard = { target: sec, until: performance.now() + 1500 };
    postPage('seek', { ms: sec * 1000 });
  }

  function play() {
    pausedByUs = false;
    postPage('play');
  }

  function pause() {
    postPage('pause');
  }

  // ---------------- 자막 트랙 고르기 & 불러오기 ----------------
  function pickTrack(tracks, lang) {
    let best = null, bestScore = -1;
    for (const t of tracks) {
      if (t.forced || !sameLang(t.lang, lang)) continue;
      let score = 0;
      if (t.lang === lang) score += 4;
      if (textFormat(t)) score += 10;
      if (t.kind === 'subtitles') score += 2;
      if (score > bestScore) { best = t; bestScore = score; }
    }
    return best;
  }

  function textFormat(track) {
    const urls = track.urls || {};
    for (const f of TEXT_FORMATS) if (urls[f] && urls[f].length) return f;
    for (const f of Object.keys(urls)) if (/vtt|dfxp|ttml|imsc|simplesdh/i.test(f) && urls[f].length) return f;
    return '';
  }

  function availableTracks() {
    if (!movieId) return [];
    const exact = tracksByMovie.get(movieId);
    if (exact && exact.length) return exact;
    // 넷플릭스 내부 번호가 주소창 번호와 다를 때: 새 목록이 잠시 안 들어오면
    // 가장 최근에 받은 목록을 이 화면에 고정해서 사용합니다
    const t = performance.now();
    if (!fallbackId && lastManifestId && t - lastManifestAt >= FALLBACK_QUIET_MS && t - routeStart >= FALLBACK_QUIET_MS) {
      fallbackId = lastManifestId;
    }
    return fallbackId ? (tracksByMovie.get(fallbackId) || []) : [];
  }

  function loadLines() {
    const tracks = availableTracks();
    const langs = [S.lang1, S.lang2, S.lang3];
    langs.forEach((lang, i) => {
      const line = lines[i];
      if (!lang) {
        if (line.status !== 'none') { lines[i] = blankLine(); bump(); }
        return;
      }
      if (!tracks.length) {
        if (line.lang !== lang || line.status !== 'waiting') {
          lines[i] = Object.assign(blankLine(), { lang, status: 'waiting' });
          bump();
        }
        return;
      }
      const tr = pickTrack(tracks, lang);
      if (!tr) {
        if (line.lang !== lang || line.status !== 'missing') {
          lines[i] = Object.assign(blankLine(), { lang, status: 'missing' });
          bump();
        }
        return;
      }
      const fmt = textFormat(tr);
      const hasAnyUrl = Object.keys(tr.urls || {}).length > 0;
      if (!fmt) {
        const st = hasAnyUrl ? 'image' : 'nourl';
        if (line.lang !== lang || line.status !== st) {
          lines[i] = Object.assign(blankLine(), { lang, status: st, label: tr.label });
          bump();
        }
        return;
      }
      const key = movieId + '|' + tr.id + '|' + fmt;
      if (line.key === key && (line.status === 'ok' || line.status === 'loading')) return;
      const nl = Object.assign(blankLine(), { lang, key, status: 'loading', fmt, label: tr.label, trackKind: tr.kind });
      lines[i] = nl;
      bump();
      chrome.runtime.sendMessage({ type: 'fetchSubtitle', urls: tr.urls[fmt] }, (res) => {
        if (chrome.runtime.lastError) res = { ok: false, error: chrome.runtime.lastError.message };
        if (lines[i] !== nl) return; // 그 사이 설정이 바뀜
        if (!res || !res.ok) {
          nl.status = 'error';
          nl.error = res && res.error;
          toast(NF.langName(lang) + ' 자막을 불러오지 못했어요: ' + (nl.error || ''));
        } else {
          nl.raw = res.text;
          applyParse(nl);
          nl.status = nl.cues.length ? 'ok' : 'error';
          if (!nl.cues.length) nl.error = '자막 내용이 비어 있음';
        }
        bump();
        if (sameLang(lang, 'ja') || [S.lang1, S.lang2, S.lang3].some((l) => sameLang(l, 'ja'))) ensureJapanese();
      });
    });
  }

  function applyParse(line) {
    try {
      let cues = P.parseSubtitle(line.raw, line.fmt);
      if (S.removeSDH) cues = P.removeSdh(cues);
      line.cues = cues;
    } catch (e) {
      line.cues = [];
      line.error = String(e.message || e);
    }
  }

  function bump() {
    navLine = lines.findIndex((l) => l.status === 'ok' && l.cues.length);
    renderVersion++;
    updateNativeHide();
    if (sidebarOpen) renderSidebar();
    updateStatusBadge();
  }

  function ensureJapanese() {
    if (!S.furigana && !lines.some((l) => sameLang(l.lang, 'ja'))) return;
    if (JA.isReady()) return;
    JA.load().then(() => { renderVersion++; if (sidebarOpen) renderSidebar(); })
      .catch((e) => console.warn('[이중자막 스터디] 일본어 사전 로드 실패', e));
  }

  // ---------------- 기계 번역 ----------------
  function machineText(text, from, to, noFetch) {
    const k = from + '>' + to + '|' + text;
    if (mtCache.has(k)) return mtCache.get(k);
    if (noFetch) return null;
    mtCache.set(k, null);
    DICT.send({ type: 'translate', text: text.replace(/\n/g, ' '), from, to }).then((r) => {
      mtCache.set(k, r && r.ok ? r.result.text : '');
      renderVersion++;
    });
    return null;
  }

  function lineTextsFor(i, noFetch) {
    // 문장 i에 대해 각 줄에 보일 텍스트
    const nav = lines[navLine];
    const cue = nav.cues[i];
    return lines.map((l, j) => {
      if (j === navLine) return { text: cue.text, lang: l.lang };
      if (l.status === 'ok') {
        return { text: overlapping(l.cues, cue.start, cue.end).map((c) => c.text).join('\n'), lang: l.lang };
      }
      if (l.lang && S.machineTranslate && l.status !== 'loading' && l.status !== 'waiting') {
        const mt = machineText(cue.text, nav.lang, l.lang, noFetch);
        return { text: mt || '', lang: l.lang, mt: true };
      }
      return { text: '', lang: l.lang };
    });
  }

  // ---------------- UI ----------------
  let host, subsBox, lineEls, toolbar, sidebar, sideList, sideSearch, dictPanel, toastEl, statusBadge, btns = {};

  function buildUI() {
    host = el('div', 'nfxd-host');
    host.id = 'nfxd-host';

    subsBox = el('div', 'nfxd-subs');
    lineEls = [0, 1, 2].map((i) => {
      const d = el('div', 'nfxd-line nfxd-line-' + i);
      subsBox.appendChild(d);
      return d;
    });
    subsBox.addEventListener('click', onWordClick);
    subsBox.addEventListener('mouseenter', () => {
      if (!S.pauseOnHover) return;
      const v = getVideo();
      if (v && !v.paused) { hoverPaused = true; pause(); }
    });
    subsBox.addEventListener('mouseleave', () => {
      if (hoverPaused && !dictOpen) { hoverPaused = false; play(); }
    });

    toolbar = el('div', 'nfxd-toolbar');
    const mk = (id, label, title, fn) => {
      const b = el('button', 'nfxd-tb nfxd-tb-' + id, label);
      b.title = title;
      b.addEventListener('click', (e) => { e.preventDefault(); fn(); });
      toolbar.appendChild(b);
      btns[id] = b;
      return b;
    };
    mk('prev', '⏮', '이전 문장 (A)', prevSentence);
    mk('replay', '↺', '현재 문장 다시 듣기 (S)', replaySentence);
    mk('next', '⏭', '다음 문장 (D)', nextSentence);
    toolbar.appendChild(el('span', 'nfxd-tb-sep'));
    mk('loop', '반복', '문장 반복 켜기/끄기 (R)', toggleLoop);
    mk('autopause', '자동정지', '문장마다 자동 정지 (Q)', toggleAutoPause);
    mk('blur', '가리기', '자막 가리기 모드 바꾸기 (B)', cycleBlur);
    toolbar.appendChild(el('span', 'nfxd-tb-sep'));
    mk('slower', '−', '느리게 (Z)', () => changeSpeed(-0.1));
    btns.speed = el('span', 'nfxd-tb-speed', '1.0x');
    btns.speed.title = '재생 속도 (클릭하면 1.0x)';
    btns.speed.addEventListener('click', () => setSpeed(1));
    toolbar.appendChild(btns.speed);
    mk('faster', '+', '빠르게 (X)', () => changeSpeed(0.1));
    toolbar.appendChild(el('span', 'nfxd-tb-sep'));
    mk('save', '☆ 저장', '현재 문장 저장 (E)', saveCurrentSentence);
    mk('script', '대본', '대본 목록 열기/닫기 (T)', toggleSidebar);
    mk('settings', '⚙', '설정 / 단어장', () => DICT.send({ type: 'openOptions' }));
    statusBadge = el('span', 'nfxd-tb-status');
    toolbar.appendChild(statusBadge);

    sidebar = el('div', 'nfxd-sidebar');
    const sh = el('div', 'nfxd-side-head');
    sh.appendChild(el('div', 'nfxd-side-title', '대본'));
    sideSearch = el('input', 'nfxd-side-search');
    sideSearch.placeholder = '검색…';
    sideSearch.addEventListener('input', () => renderSidebar());
    sh.appendChild(sideSearch);
    const sc = el('button', 'nfxd-side-close', '×');
    sc.title = '닫기 (T)';
    sc.addEventListener('click', toggleSidebar);
    sh.appendChild(sc);
    sidebar.appendChild(sh);
    sideList = el('div', 'nfxd-side-list');
    sideList.addEventListener('wheel', () => { sidebarUserScroll = performance.now(); }, { passive: true });
    sideList.addEventListener('click', onSidebarClick);
    sideList.addEventListener('click', onWordClick);
    sidebar.appendChild(sideList);

    dictPanel = el('div', 'nfxd-dict');
    toastEl = el('div', 'nfxd-toast');

    host.append(subsBox, toolbar, sidebar, dictPanel, toastEl);

    // 넷플릭스 플레이어가 클릭/키 입력을 가져가지 않게 막기
    for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel', 'keydown', 'keyup', 'keypress', 'contextmenu']) {
      host.addEventListener(type, (e) => {
        if (type.startsWith('key')) {
          if (e.target && e.target.matches && e.target.matches('input, textarea')) e.stopPropagation();
          return;
        }
        e.stopPropagation();
      });
    }
  }

  function placeHost() {
    if (!host) return;
    if (!isWatchPage()) {
      if (host.parentElement) host.remove();
      return;
    }
    const container = document.fullscreenElement || document.querySelector('.watch-video') || document.body;
    if (container && host.parentElement !== container) container.appendChild(host);
  }

  function applyStyleSettings() {
    if (!host) return;
    const scale = Math.max(0.55, Math.min(1.6, window.innerHeight / 1000));
    host.style.setProperty('--nfxd-fs', (S.fontSize * scale).toFixed(1) + 'px');
    host.style.setProperty('--nfxd-bottom', S.bottomOffset + '%');
    host.classList.toggle('nfxd-disabled', !S.enabled);
    host.classList.toggle('nfxd-no-toolbar', !S.showToolbar);
    host.classList.toggle('nfxd-sidebar-open', sidebarOpen);
    lineEls.forEach((d, i) => {
      const blur = S.blurMode === 'all' || (S.blurMode === 'original' && i === 0) || (S.blurMode === 'translation' && i > 0);
      d.classList.toggle('nfxd-blur', blur);
    });
    btns.loop.classList.toggle('nfxd-on', loopOn);
    btns.loop.textContent = loopOn ? '반복 ' + loopLabel() : '반복';
    btns.autopause.classList.toggle('nfxd-on', S.autoPause);
    btns.blur.classList.toggle('nfxd-on', S.blurMode !== 'none');
    btns.blur.textContent = { none: '가리기', translation: '번역 가림', original: '원문 가림', all: '모두 가림' }[S.blurMode] || '가리기';
    btns.speed.textContent = S.playbackRate.toFixed(1) + 'x';
    updateNativeHide();
  }

  function loopLabel() {
    return S.loopCount === 0 ? '∞' : Math.min(loopPlays, S.loopCount) + '/' + S.loopCount;
  }

  function updateNativeHide() {
    const anyOk = lines.some((l) => l.status === 'ok');
    document.documentElement.classList.toggle('nfxd-hide-native', !!(S.enabled && S.hideNative && anyOk && isWatchPage()));
  }

  function updateStatusBadge() {
    if (!statusBadge) return;
    const parts = [];
    lines.forEach((l) => {
      if (!l.lang) return;
      const name = NF.langName(l.lang);
      const st = {
        ok: '', loading: '불러오는 중', waiting: '대기', missing: '없음',
        nourl: '메뉴에서 선택 필요', image: '이미지 자막', error: '오류', none: ''
      }[l.status];
      if (st) parts.push(name + ': ' + st);
    });
    statusBadge.textContent = parts.join(' · ');
    statusBadge.title = parts.length ? '자막 상태. "메뉴에서 선택 필요"이면 넷플릭스 자막 메뉴에서 그 언어를 한 번 선택해 주세요.' : '';
  }

  let toastTimer = 0;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('nfxd-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('nfxd-show'), 1600);
  }

  // 한 줄을 그립니다 (단어 클릭, 후리가나)
  function renderLineInto(div, info) {
    div.innerHTML = '';
    div.classList.toggle('nfxd-mt', !!info.mt);
    div.lang = info.lang || '';
    if (!info.text) { div.classList.add('nfxd-empty'); return; }
    div.classList.remove('nfxd-empty');
    div.appendChild(buildRich(info.text, info.lang));
  }

  function buildRich(text, lang) {
    const frag = document.createDocumentFragment();
    const clickable = lang && !sameLang(lang, S.nativeLang);
    const parts = text.split('\n');
    parts.forEach((part, pi) => {
      if (pi) frag.appendChild(document.createElement('br'));
      const span = el('span', 'nfxd-text-line');
      if (!clickable) {
        span.textContent = part;
      } else {
        const isJa = sameLang(lang, 'ja');
        const toks = isJa ? JA.tokenize(part) : JA.segmentGeneric(part, lang);
        for (const tk of toks) {
          if (!tk.word) { span.appendChild(document.createTextNode(tk.surface)); continue; }
          const w = el('span', 'nfxd-w');
          w.dataset.word = tk.surface;
          w.dataset.base = tk.base;
          w.dataset.lang = lang;
          if (tk.reading) w.dataset.reading = tk.reading;
          if (isJa && S.furigana && tk.furi.some((f) => f.r)) {
            for (const f of tk.furi) {
              if (f.r) {
                const rb = document.createElement('ruby');
                rb.appendChild(document.createTextNode(f.t));
                const rt = document.createElement('rt');
                rt.textContent = f.r;
                rb.appendChild(rt);
                w.appendChild(rb);
              } else {
                w.appendChild(document.createTextNode(f.t));
              }
            }
          } else {
            w.textContent = tk.surface;
          }
          span.appendChild(w);
        }
      }
      frag.appendChild(span);
    });
    return frag;
  }

  function renderSubs(t, v) {
    let infos = null;
    let idx = -1;
    if (navLine >= 0) {
      const nav = lines[navLine].cues;
      const a = guard ? watchIdx : findActive(nav, t);
      if (a >= 0) idx = a;
      else {
        const ls = findLastStarted(nav, t);
        // 멈춰 있을 때는 방금 끝난 문장을 계속 보여줍니다
        if (ls >= 0 && v && v.paused && t <= nav[ls].end + 2) idx = ls;
      }
      if (idx >= 0) infos = lineTextsFor(idx);
    }
    if (!infos) {
      // 기준 줄에 문장이 없을 때는 다른 줄의 현재 자막만 보여줍니다
      infos = lines.map((l) => {
        if (l.status !== 'ok') return { text: '', lang: l.lang };
        const a = findActive(l.cues, t);
        return { text: a >= 0 ? l.cues[a].text : '', lang: l.lang };
      });
    }
    displayIdx = idx;
    const key = renderVersion + '|' + idx + '|' + infos.map((x) => x.text).join('\u0001') + '|' + JA.isReady();
    if (key === lastDisplayKey) return;
    lastDisplayKey = key;
    infos.forEach((info, i) => renderLineInto(lineEls[i], info));
    if (idx >= 0 && S.machineTranslate) {
      // 다음 문장 번역을 미리 받아둡니다
      const nav = lines[navLine];
      const nxt = nav.cues[idx + 1];
      if (nxt) lines.forEach((l, j) => {
        if (j !== navLine && l.lang && l.status !== 'ok' && l.status !== 'loading' && l.status !== 'waiting') machineText(nxt.text, nav.lang, l.lang);
      });
    }
  }

  // ---------------- 대본 사이드바 ----------------
  function renderSidebar() {
    if (!sideList) return;
    sideList.innerHTML = '';
    sidebarActive = -1;
    if (navLine < 0) {
      sideList.appendChild(el('div', 'nfxd-side-empty', availableTracks().length ? '자막을 불러오는 중이거나 선택한 언어의 자막이 없어요.' : '자막 정보를 기다리는 중… 영상이 재생되지 않으면 페이지를 새로고침해 주세요.'));
      return;
    }
    const q = (sideSearch.value || '').trim().toLowerCase();
    const nav = lines[navLine].cues;
    const frag = document.createDocumentFragment();
    nav.forEach((cue, i) => {
      const texts = lineTextsFor(i, true);
      if (q && !texts.some((x) => x.text.toLowerCase().includes(q))) return;
      const item = el('div', 'nfxd-side-item');
      item.dataset.idx = i;
      const top = el('div', 'nfxd-side-meta');
      top.appendChild(el('span', 'nfxd-side-time', fmtTime(cue.start)));
      const star = el('button', 'nfxd-side-star', '☆');
      star.title = '이 문장 저장';
      star.dataset.save = i;
      top.appendChild(star);
      item.appendChild(top);
      texts.forEach((x, j) => {
        if (!x.text) return;
        const d = el('div', 'nfxd-side-line nfxd-side-line-' + j + (x.mt ? ' nfxd-mt' : ''));
        const blur = S.blurMode === 'all' || (S.blurMode === 'original' && j === 0) || (S.blurMode === 'translation' && j > 0);
        if (blur) d.classList.add('nfxd-blur');
        d.appendChild(j === 0 ? buildRich(x.text, x.lang) : document.createTextNode(x.text));
        item.appendChild(d);
      });
      frag.appendChild(item);
    });
    sideList.appendChild(frag);
    syncSidebarActive(true);
  }

  function syncSidebarActive(force) {
    if (!sidebarOpen || !sideList) return;
    if (!force && displayIdx === sidebarActive) return;
    const prev = sideList.querySelector('.nfxd-side-item.nfxd-active');
    if (prev) prev.classList.remove('nfxd-active');
    sidebarActive = displayIdx;
    if (displayIdx < 0) return;
    const cur = sideList.querySelector('.nfxd-side-item[data-idx="' + displayIdx + '"]');
    if (cur) {
      cur.classList.add('nfxd-active');
      if (performance.now() - sidebarUserScroll > 4000) {
        const top = cur.offsetTop - sideList.clientHeight / 3;
        sideList.scrollTo({ top, behavior: force ? 'auto' : 'smooth' });
      }
    }
  }

  function onSidebarClick(e) {
    if (e.target.closest('.nfxd-w')) return; // 단어 클릭은 사전으로
    const star = e.target.closest('[data-save]');
    if (star) {
      saveSentence(parseInt(star.dataset.save, 10)).then((r) => {
        star.textContent = '★';
        toast(r.added ? '문장을 저장했어요' : '이미 저장된 문장이에요');
      });
      return;
    }
    const item = e.target.closest('.nfxd-side-item');
    if (item) goTo(parseInt(item.dataset.idx, 10));
  }

  function toggleSidebar() {
    sidebarOpen = !sidebarOpen;
    applyStyleSettings();
    if (sidebarOpen) renderSidebar();
  }

  // ---------------- 사전 ----------------
  function onWordClick(e) {
    const w = e.target.closest('.nfxd-w');
    if (!w) return;
    e.preventDefault();
    const v = getVideo();
    if (v && !v.paused) { pause(); pausedByUs = true; }
    if (hoverPaused) pausedByUs = true;
    hoverPaused = false;
    subsBox.querySelectorAll('.nfxd-w.nfxd-selected').forEach((x) => x.classList.remove('nfxd-selected'));
    w.classList.add('nfxd-selected');
    const lang = w.dataset.lang;
    const sentenceIdx = sidebarOpen && w.closest('.nfxd-side-item') ? parseInt(w.closest('.nfxd-side-item').dataset.idx, 10) : displayIdx;
    openDict({ word: w.dataset.word, base: w.dataset.base, reading: w.dataset.reading || '', lang, sentenceIdx });
  }

  function positionDict() {
    // 자막 바로 위에 사전 창을 띄웁니다
    const hostRect = host.getBoundingClientRect();
    const subRect = subsBox.getBoundingClientRect();
    const top = subRect.height ? subRect.top : hostRect.bottom * 0.8;
    dictPanel.style.bottom = Math.max(12, hostRect.bottom - top + 12) + 'px';
  }

  function openDict(info) {
    dictOpen = true;
    host.classList.add('nfxd-dict-visible');
    positionDict();
    DICT.show({
      panel: dictPanel,
      word: info.word,
      base: info.base,
      reading: info.reading,
      lang: info.lang,
      nativeLang: S.nativeLang,
      onClose: closeDict,
      onSave: async (r) => {
        const ctx = info.sentenceIdx >= 0 && navLine >= 0 ? lineTextsFor(info.sentenceIdx) : null;
        const cue = ctx ? lines[navLine].cues[info.sentenceIdx] : null;
        const res = await NF.addItem({
          type: 'word',
          text: r.text,
          surface: r.surface,
          reading: r.reading,
          meaning: r.meaning,
          lang: info.lang,
          context: ctx ? ctx[0].text : '',
          translation: ctx ? ctx.slice(1).map((x) => x.text).filter(Boolean).join('\n') : '',
          movieId,
          title: titles.get(movieId) || '',
          time: cue ? cue.start : now()
        });
        toast(res.added ? '단어를 저장했어요' : '이미 저장된 단어예요');
        return res;
      }
    });
  }

  function closeDict() {
    dictOpen = false;
    host.classList.remove('nfxd-dict-visible');
    dictPanel.classList.remove('nfxd-open');
    dictPanel.__nfxdToken = null;
    host.querySelectorAll('.nfxd-w.nfxd-selected').forEach((x) => x.classList.remove('nfxd-selected'));
    if (pausedByUs) play();
  }

  // ---------------- 저장 ----------------
  async function saveSentence(i) {
    if (navLine < 0 || i < 0) return { added: false };
    const cue = lines[navLine].cues[i];
    const texts = lineTextsFor(i);
    return NF.addItem({
      type: 'sentence',
      text: texts[0].text || cue.text,
      translation: texts.slice(1).map((x) => x.text).filter(Boolean).join('\n'),
      lang: lines[0].lang || lines[navLine].lang,
      movieId,
      title: titles.get(movieId) || '',
      time: cue.start,
      end: cue.end
    });
  }

  function currentIndex() {
    if (navLine < 0) return -1;
    if (displayIdx >= 0) return displayIdx;
    return findLastStarted(lines[navLine].cues, now());
  }

  async function saveCurrentSentence() {
    const i = currentIndex();
    if (i < 0) { toast('저장할 문장이 없어요'); return; }
    const r = await saveSentence(i);
    toast(r.added ? '문장을 저장했어요 ★' : '이미 저장된 문장이에요');
  }

  // ---------------- 문장 이동 / 반복 / 자동 정지 ----------------
  function goTo(i, opts) {
    if (navLine < 0) return;
    const nav = lines[navLine].cues;
    i = Math.max(0, Math.min(nav.length - 1, i));
    watchIdx = i;
    autoPausedIdx = -1;
    loopIdx = i; loopPlays = 1; loopDoneIdx = -1;
    seekTo(nav[i].start + 0.01);
    if (!opts || opts.play !== false) play();
    applyStyleSettings();
  }

  function heldIndex() {
    if (navLine < 0) return -1;
    const nav = lines[navLine].cues;
    const t = now();
    const a = findActive(nav, t);
    if (a >= 0) return a;
    const ls = findLastStarted(nav, t);
    if (ls >= 0 && t - nav[ls].end < 0.6) return ls;
    return -1;
  }

  function prevSentence() {
    if (navLine < 0) return toast('자막이 아직 없어요');
    const cur = heldIndex();
    if (cur >= 0) goTo(cur - 1);
    else goTo(findLastStarted(lines[navLine].cues, now()));
  }

  function nextSentence() {
    if (navLine < 0) return toast('자막이 아직 없어요');
    const cur = heldIndex();
    if (cur >= 0) goTo(cur + 1);
    else goTo(findLastStarted(lines[navLine].cues, now() + 0.05) + 1);
  }

  function replaySentence() {
    if (navLine < 0) return toast('자막이 아직 없어요');
    const cur = heldIndex();
    goTo(cur >= 0 ? cur : findLastStarted(lines[navLine].cues, now()));
  }

  function toggleLoop() {
    loopOn = !loopOn;
    const i = heldIndex();
    loopIdx = i; loopPlays = 1; loopDoneIdx = -1;
    applyStyleSettings();
    toast(loopOn ? '문장 반복 켬 (' + (S.loopCount === 0 ? '무한' : S.loopCount + '번씩') + ')' : '문장 반복 끔');
  }

  function toggleAutoPause() {
    NF.setSettings({ autoPause: !S.autoPause });
    toast(!S.autoPause ? '문장마다 자동 정지 켬' : '자동 정지 끔');
  }

  function cycleBlur() {
    const order = ['none', 'translation', 'original', 'all'];
    const nxt = order[(order.indexOf(S.blurMode) + 1) % order.length];
    NF.setSettings({ blurMode: nxt });
    toast({ none: '자막 가리기 끔', translation: '번역 줄 가림 (마우스를 올리면 보임)', original: '공부 언어 가림 (마우스를 올리면 보임)', all: '모든 자막 가림' }[nxt]);
  }

  function setSpeed(r) {
    r = Math.round(Math.max(0.3, Math.min(2.5, r)) * 10) / 10;
    NF.setSettings({ playbackRate: r });
    S.playbackRate = r;
    applySpeed();
    applyStyleSettings();
    toast('재생 속도 ' + r.toFixed(1) + 'x');
  }

  function changeSpeed(d) { setSpeed(S.playbackRate + d); }

  let speedVideo = null;
  function applySpeed() {
    const v = getVideo();
    if (!v) return;
    if (Math.abs(v.playbackRate - S.playbackRate) > 0.001) v.playbackRate = S.playbackRate;
    speedVideo = v;
  }

  function tick() {
    requestAnimationFrame(tick);
    if (!isWatchPage() || !host || !host.parentElement) return;
    const v = getVideo();
    if (!v) return;
    if (v !== speedVideo) applySpeed();
    const t = now();

    if (guard) {
      if (Math.abs(t - guard.target) < 0.5 || performance.now() > guard.until) guard = null;
    }
    if (!S.enabled) {
      if (lastDisplayKey !== 'off') { lineEls.forEach((d) => { d.innerHTML = ''; }); lastDisplayKey = 'off'; }
      return;
    }

    if (navLine >= 0 && !guard) {
      const nav = lines[navLine].cues;
      if (Math.abs(t - lastT) > 1.5) autoPausedIdx = -1; // 사용자가 직접 시간 이동
      const a = findActive(nav, t);
      if (a >= 0 && a !== watchIdx) {
        watchIdx = a;
        if (a !== loopIdx) { loopIdx = a; loopPlays = 1; loopDoneIdx = -1; applyStyleSettings(); }
      }
      const cue = nav[watchIdx];
      if (cue && !v.paused && t >= cue.end - END_EPS && t < cue.end + 1.5) {
        if (loopOn && loopDoneIdx !== watchIdx && (S.loopCount === 0 || loopPlays < S.loopCount)) {
          loopIdx = watchIdx;
          loopPlays++;
          autoPausedIdx = -1;
          seekTo(cue.start + 0.01);
          applyStyleSettings();
        } else {
          if (loopOn && loopDoneIdx !== watchIdx) loopDoneIdx = watchIdx;
          if (S.autoPause && autoPausedIdx !== watchIdx) {
            autoPausedIdx = watchIdx;
            pause();
          }
        }
      }
    }
    lastT = t;

    renderSubs(t, v);
    syncSidebarActive(false);
    host.classList.toggle('nfxd-mouse-active', performance.now() - lastMouse < 2800);
  }

  // ---------------- 키보드 ----------------
  const KEYMAP = {
    KeyA: prevSentence,
    KeyD: nextSentence,
    KeyS: replaySentence,
    KeyR: toggleLoop,
    KeyQ: toggleAutoPause,
    KeyB: cycleBlur,
    KeyT: toggleSidebar,
    KeyZ: () => changeSpeed(-0.1),
    KeyX: () => changeSpeed(0.1),
    KeyE: saveCurrentSentence
  };

  window.addEventListener('keydown', (e) => {
    if (!isWatchPage()) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tgt = e.target;
    if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
    if (e.code === 'Escape' && dictOpen) {
      closeDict();
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (e.code === 'KeyV' && !e.shiftKey) {
      NF.setSettings({ enabled: !S.enabled });
      toast(!S.enabled ? '이중자막 켬' : '이중자막 끔 (V로 다시 켜기)');
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }
    if (!S.enabled) return;
    const fn = KEYMAP[e.code];
    if (!fn || e.shiftKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat || e.code === 'KeyZ' || e.code === 'KeyX') fn();
  }, true);

  ['keyup', 'keypress'].forEach((type) => window.addEventListener(type, (e) => {
    if (!isWatchPage() || !S.enabled || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const tgt = e.target;
    if (tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName))) return;
    if (KEYMAP[e.code] || (e.code === 'Escape' && dictOpen)) e.stopImmediatePropagation();
  }, true));

  // ---------------- 팝업과 통신 ----------------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'getStatus') {
      sendResponse({
        onWatch: isWatchPage(),
        movieId,
        title: titles.get(movieId) || '',
        tracks: availableTracks().filter((t) => !t.forced).map((t) => ({ lang: t.lang, label: t.label, kind: t.kind, text: !!textFormat(t) })),
        lines: lines.map((l) => ({ lang: l.lang, status: l.status, count: l.cues.length, error: l.error || '' })),
        manifestCount,
        knownIds: Array.from(tracksByMovie.keys()),
        loopOn
      });
    }
  });

  // ---------------- 설정 변경 ----------------
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    const prev = S;
    S = Object.assign({}, S);
    for (const [k, c] of Object.entries(changes)) if (k in NF.DEFAULTS) S[k] = c.newValue === undefined ? NF.DEFAULTS[k] : c.newValue;
    if (prev.removeSDH !== S.removeSDH) {
      lines.forEach((l) => { if (l.raw) { applyParse(l); } });
    }
    if (prev.lang1 !== S.lang1 || prev.lang2 !== S.lang2 || prev.lang3 !== S.lang3) {
      lines = [0, 1, 2].map((i) => (lines[i].lang === [S.lang1, S.lang2, S.lang3][i] ? lines[i] : blankLine()));
      loadLines();
    }
    if (S.furigana || [S.lang1, S.lang2, S.lang3].some((l) => sameLang(l, 'ja'))) ensureJapanese();
    if (prev.playbackRate !== S.playbackRate) applySpeed();
    bump();
    applyStyleSettings();
  });

  // ---------------- 페이지 감시 ----------------
  function onRoute() {
    const id = currentMovieId();
    if (id === movieId) return;
    movieId = id;
    fallbackId = null;
    routeStart = performance.now();
    setTimeout(loadLines, FALLBACK_QUIET_MS + 100);
    lines = [blankLine(), blankLine(), blankLine()];
    navLine = -1;
    watchIdx = -1; autoPausedIdx = -1; loopIdx = -1; loopDoneIdx = -1;
    timeOffset = 0;
    if (dictOpen) closeDict();
    bump();
    if (id) {
      postPage('getTracks', { movieId: id });
      loadLines();
    }
    placeHost();
  }

  function init() {
    buildUI();
    applyStyleSettings();
    document.addEventListener('mousemove', () => { lastMouse = performance.now(); }, true);
    document.addEventListener('fullscreenchange', () => setTimeout(placeHost, 50));
    window.addEventListener('resize', applyStyleSettings);
    setInterval(() => {
      onRoute();
      placeHost();
      if (isWatchPage()) {
        postPage('timeSync');
        const tEl = document.querySelector('[data-uia="video-title"]');
        if (tEl && movieId) {
          const txt = Array.from(tEl.querySelectorAll('h4, span')).map((x) => x.textContent.trim()).filter(Boolean).join(' · ') || tEl.textContent.trim();
          if (txt) titles.set(movieId, txt);
        }
      }
    }, 700);
    onRoute();
    requestAnimationFrame(tick);
  }

  NF.getSettings().then((s) => {
    S = s;
    if (S.furigana && [S.lang1, S.lang2, S.lang3].some((l) => sameLang(l, 'ja'))) ensureJapanese();
    if (document.body) init();
    else document.addEventListener('DOMContentLoaded', init, { once: true });
  });
})();
