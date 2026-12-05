/* 백그라운드 서비스 워커: 자막 파일 다운로드, 번역, 사전 검색 */
'use strict';

const translateCache = new Map();

function allowedSubtitleUrl(url) {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') &&
      (u.hostname.endsWith('.nflxvideo.net') || u.hostname.endsWith('.netflix.com'));
  } catch (e) {
    return false;
  }
}

async function fetchSubtitle(urls) {
  let lastErr = '자막 주소가 없습니다';
  for (const url of urls) {
    if (!allowedSubtitleUrl(url)) { lastErr = '허용되지 않은 주소'; continue; }
    try {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) { lastErr = 'HTTP ' + res.status; continue; }
      return { ok: true, text: await res.text() };
    } catch (e) {
      lastErr = String(e && e.message || e);
    }
  }
  return { ok: false, error: lastErr };
}

function gtxLang(code) {
  if (!code) return 'auto';
  if (code === 'zh-Hans') return 'zh-CN';
  if (code === 'zh-Hant') return 'zh-TW';
  return code.split('-')[0];
}

async function translate(text, from, to) {
  const key = [from, to, text].join('\u0001');
  if (translateCache.has(key)) return translateCache.get(key);
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&dt=bd' +
    '&sl=' + encodeURIComponent(gtxLang(from)) + '&tl=' + encodeURIComponent(gtxLang(to)) +
    '&q=' + encodeURIComponent(text);
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error('번역 실패 (HTTP ' + res.status + ')');
  const data = await res.json();
  const result = {
    text: (data[0] || []).map((x) => (x && x[0]) || '').join(''),
    // 단어일 때: 품사별 뜻 목록
    dict: Array.isArray(data[1]) ? data[1].map((d) => ({ pos: d[0], terms: (d[1] || []).slice(0, 8) })) : []
  };
  if (translateCache.size > 2000) translateCache.clear();
  translateCache.set(key, result);
  return result;
}

async function dictEnglish(word) {
  const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word.toLowerCase()), { credentials: 'omit' });
  if (res.status === 404) return { entries: [] };
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  const entries = [];
  for (const e of data.slice(0, 2)) {
    const phonetic = e.phonetic || ((e.phonetics || []).find((p) => p.text) || {}).text || '';
    const audio = ((e.phonetics || []).find((p) => p.audio) || {}).audio || '';
    for (const m of (e.meanings || []).slice(0, 4)) {
      entries.push({
        word: e.word, phonetic, audio,
        pos: m.partOfSpeech,
        defs: (m.definitions || []).slice(0, 3).map((d) => ({ def: d.definition, example: d.example || '' }))
      });
    }
  }
  return { entries };
}

async function dictJapanese(word) {
  const res = await fetch('https://jisho.org/api/v1/search/words?keyword=' + encodeURIComponent(word), { credentials: 'omit' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  const entries = (data.data || []).slice(0, 3).map((d) => ({
    word: (d.japanese[0] && (d.japanese[0].word || d.japanese[0].reading)) || word,
    reading: (d.japanese[0] && d.japanese[0].reading) || '',
    jlpt: (d.jlpt || []).join(', ').replace(/jlpt-/g, '').toUpperCase(),
    senses: (d.senses || []).slice(0, 3).map((s) => ({
      pos: (s.parts_of_speech || []).join(', '),
      defs: (s.english_definitions || []).slice(0, 5).join('; ')
    }))
  }));
  return { entries };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const run = async () => {
    switch (msg && msg.type) {
      case 'fetchSubtitle': return fetchSubtitle(msg.urls || []);
      case 'translate': return { ok: true, result: await translate(msg.text, msg.from, msg.to) };
      case 'dictEn': return { ok: true, result: await dictEnglish(msg.word) };
      case 'dictJa': return { ok: true, result: await dictJapanese(msg.word) };
      case 'openOptions': chrome.runtime.openOptionsPage(); return { ok: true };
      default: return { ok: false, error: 'unknown message' };
    }
  };
  run().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});
