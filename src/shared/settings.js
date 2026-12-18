/* 설정 기본값, 설정 화면 구성, 저장 항목 관리 (팝업, 옵션 페이지, 콘텐츠 스크립트 공용) */
(function (root) {
  'use strict';

  const DEFAULTS = {
    enabled: true,
    lang1: 'en',          // 1번 줄: 공부하는 언어
    lang2: 'ko',          // 2번 줄: 번역(모국어)
    lang3: '',            // 3번 줄: 선택
    hideNative: true,     // 넷플릭스 기본 자막 숨기기
    autoPause: false,     // 문장마다 자동 정지
    loopCount: 3,         // 반복 모드에서 문장당 재생 횟수 (0 = 무한)
    blurMode: 'none',     // none | translation | original | all
    furigana: true,       // 일본어 후리가나
    removeSDH: true,      // [웃음], (음악) 같은 효과음 설명 제거
    pauseOnHover: false,  // 자막에 마우스를 올리면 일시정지
    machineTranslate: false, // 번역 자막이 없으면 기계 번역으로 채우기 (사용자가 켜야 동작)
    showToolbar: true,
    fontSize: 30,
    bottomOffset: 10,     // 화면 아래에서 띄울 거리(%)
    playbackRate: 1,
    nativeLang: 'ko'      // 사전/번역 결과 언어
  };

  const LANGS = [
    ['en', '영어'], ['ja', '일본어'], ['ko', '한국어'], ['zh-Hans', '중국어(간체)'],
    ['zh-Hant', '중국어(번체)'], ['es', '스페인어'], ['fr', '프랑스어'], ['de', '독일어'],
    ['it', '이탈리아어'], ['pt', '포르투갈어'], ['ru', '러시아어'], ['vi', '베트남어'],
    ['th', '태국어'], ['id', '인도네시아어'], ['ar', '아랍어'], ['tr', '터키어']
  ];

  const SCHEMA = [
    { key: 'enabled', label: '이중자막 켜기', type: 'bool' },
    { key: 'lang1', label: '1번 줄 (공부할 언어)', type: 'lang' },
    { key: 'lang2', label: '2번 줄 (번역)', type: 'lang', allowEmpty: true },
    { key: 'lang3', label: '3번 줄 (선택)', type: 'lang', allowEmpty: true },
    { key: 'autoPause', label: '문장마다 자동 정지', type: 'bool' },
    { key: 'loopCount', label: '반복 모드: 문장당 재생 횟수 (0 = 무한)', type: 'number', min: 0, max: 20 },
    { key: 'blurMode', label: '자막 가리기 (마우스를 올리면 보임)', type: 'select', options: [
      ['none', '가리지 않음'], ['translation', '번역 줄 가리기'], ['original', '공부 언어 가리기'], ['all', '모두 가리기']
    ] },
    { key: 'furigana', label: '일본어 후리가나 표시', type: 'bool' },
    { key: 'removeSDH', label: '효과음 설명 제거 ([웃음] 등)', type: 'bool' },
    { key: 'hideNative', label: '넷플릭스 기본 자막 숨기기', type: 'bool' },
    { key: 'pauseOnHover', label: '자막에 마우스를 올리면 일시정지', type: 'bool' },
    { key: 'machineTranslate', label: '번역 자막이 없으면 기계 번역 사용', type: 'bool' },
    { key: 'showToolbar', label: '화면 위 조작 버튼 표시', type: 'bool' },
    { key: 'fontSize', label: '글자 크기', type: 'range', min: 14, max: 64, unit: 'px' },
    { key: 'bottomOffset', label: '자막 높이 (아래에서)', type: 'range', min: 0, max: 45, unit: '%' }
  ];

  const ITEMS_KEY = 'nfxd_items';

  function langName(code) {
    if (!code) return '';
    const hit = LANGS.find(([c]) => c === code) || LANGS.find(([c]) => code.split('-')[0] === c.split('-')[0]);
    return hit ? hit[1] : code;
  }

  function getSettings() {
    return new Promise((resolve) => {
      chrome.storage.sync.get(DEFAULTS, (s) => resolve(Object.assign({}, DEFAULTS, s)));
    });
  }

  function setSettings(patch) {
    return new Promise((resolve) => chrome.storage.sync.set(patch, resolve));
  }

  function getItems() {
    return new Promise((resolve) => {
      chrome.storage.local.get({ [ITEMS_KEY]: [] }, (r) => resolve(r[ITEMS_KEY] || []));
    });
  }

  function setItems(items) {
    return new Promise((resolve) => chrome.storage.local.set({ [ITEMS_KEY]: items }, resolve));
  }

  async function addItem(item) {
    const items = await getItems();
    const dup = items.find((x) => x.type === item.type && x.text === item.text && x.movieId === item.movieId);
    if (dup) return { added: false, item: dup };
    const full = Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), created: Date.now() }, item);
    items.unshift(full);
    await setItems(items);
    return { added: true, item: full };
  }

  /**
   * 설정 폼을 만듭니다. available: 현재 작품에 있는 언어 코드 목록(없으면 null)
   */
  function renderSettingsForm(container, settings, onChange, options) {
    options = options || {};
    const available = options.available || null;
    const only = options.only || null;
    container.innerHTML = '';
    for (const f of SCHEMA) {
      if (only && !only.includes(f.key)) continue;
      const row = document.createElement('label');
      row.className = 'nfxd-row nfxd-row-' + f.type;
      const name = document.createElement('span');
      name.className = 'nfxd-row-label';
      name.textContent = f.label;
      let input;
      if (f.type === 'bool') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!settings[f.key];
        input.addEventListener('change', () => onChange({ [f.key]: input.checked }));
        row.append(input, name);
      } else if (f.type === 'lang' || f.type === 'select') {
        input = document.createElement('select');
        let opts;
        if (f.type === 'lang') {
          const codes = LANGS.map(([c, n]) => [c, n]);
          if (available) {
            for (const a of available) {
              if (!codes.some(([c]) => c === a.lang)) codes.push([a.lang, a.label || a.lang]);
            }
          }
          opts = codes.map(([c, n]) => {
            const has = available ? available.some((a) => a.lang === c || a.lang.split('-')[0] === c.split('-')[0]) : null;
            return [c, n + (has === true ? '  ✓' : has === false ? '  (이 작품에 없음)' : '')];
          });
          if (f.allowEmpty) opts.unshift(['', '사용 안 함']);
        } else {
          opts = f.options;
        }
        for (const [v, t] of opts) {
          const o = document.createElement('option');
          o.value = v; o.textContent = t;
          if (settings[f.key] === v) o.selected = true;
          input.appendChild(o);
        }
        input.addEventListener('change', () => onChange({ [f.key]: input.value }));
        row.append(name, input);
      } else if (f.type === 'number') {
        input = document.createElement('input');
        input.type = 'number'; input.min = f.min; input.max = f.max;
        input.value = settings[f.key];
        input.addEventListener('change', () => {
          const n = Math.max(f.min, Math.min(f.max, parseInt(input.value, 10) || 0));
          input.value = n;
          onChange({ [f.key]: n });
        });
        row.append(name, input);
      } else if (f.type === 'range') {
        input = document.createElement('input');
        input.type = 'range'; input.min = f.min; input.max = f.max;
        input.value = settings[f.key];
        const val = document.createElement('span');
        val.className = 'nfxd-row-value';
        val.textContent = settings[f.key] + f.unit;
        input.addEventListener('input', () => {
          val.textContent = input.value + f.unit;
          onChange({ [f.key]: parseInt(input.value, 10) });
        });
        row.append(name, input, val);
      }
      container.appendChild(row);
    }
  }

  root.NFXD = Object.assign(root.NFXD || {}, {
    DEFAULTS, LANGS, SCHEMA, ITEMS_KEY, langName,
    getSettings, setSettings, getItems, setItems, addItem, renderSettingsForm
  });
})(typeof self !== 'undefined' ? self : this);
