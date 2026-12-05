/*
 * 페이지(MAIN world)에서 실행되는 스크립트.
 * 1) 넷플릭스가 받아오는 재생 정보(manifest)에서 자막 트랙 목록을 가로챕니다.
 * 2) 넷플릭스 내부 플레이어 API로 시간 이동(seek)을 처리합니다.
 *    (<video>.currentTime을 직접 바꾸면 넷플릭스가 M7375 오류를 냅니다.)
 * 콘텐츠 스크립트와는 window.postMessage로 통신합니다.
 */
(function () {
  'use strict';
  if (window.__nfxdInjected) return;
  window.__nfxdInjected = true;

  const FROM_PAGE = 'nfxd-page';
  const FROM_CS = 'nfxd-cs';

  // 텍스트 기반 자막 형식. 앞에 있을수록 우선 사용합니다.
  const TEXT_PROFILES = ['webvtt-lssdh-ios8', 'dfxp-ls-sdh', 'imsc1.1'];

  const tracksByMovie = new Map(); // movieId -> Map(trackId -> track)

  function post(type, payload) {
    window.postMessage(Object.assign({ source: FROM_PAGE, type }, payload), '*');
  }

  // --- 요청 수정: 텍스트 자막 형식과 모든 언어 자막을 요청하도록 ---
  const origStringify = JSON.stringify;
  JSON.stringify = function (value) {
    try {
      if (value && typeof value === 'object' && typeof value.url === 'string' &&
          /manifest|licensedManifest/i.test(value.url)) {
        for (const v of Object.values(value)) {
          if (!v || typeof v !== 'object') continue;
          if (Array.isArray(v.profiles)) {
            for (const p of TEXT_PROFILES) {
              if (!v.profiles.includes(p)) v.profiles.unshift(p);
            }
          }
          if ('showAllSubDubTracks' in v) v.showAllSubDubTracks = true;
        }
      }
    } catch (e) { /* 무시 */ }
    return origStringify.apply(this, arguments);
  };

  // --- 응답 가로채기: timedtexttracks 수집 ---
  const origParse = JSON.parse;
  JSON.parse = function () {
    const value = origParse.apply(this, arguments);
    try {
      if (value && typeof value === 'object') {
        const r = value.result && typeof value.result === 'object' ? value.result : value;
        if (r && Array.isArray(r.timedtexttracks) && (r.movieId || r.movieId === 0)) {
          collect(String(r.movieId), r.timedtexttracks);
        }
      }
    } catch (e) { /* 무시 */ }
    return value;
  };

  function extractUrls(track) {
    const out = {};
    const dl = track.ttDownloadables || {};
    for (const [fmt, info] of Object.entries(dl)) {
      if (!info) continue;
      const urls = [];
      if (Array.isArray(info.urls)) {
        for (const u of info.urls) if (u && u.url) urls.push(u.url);
      }
      if (info.downloadUrls && typeof info.downloadUrls === 'object') {
        for (const u of Object.values(info.downloadUrls)) if (typeof u === 'string') urls.push(u);
      }
      if (urls.length) out[fmt] = urls;
    }
    return out;
  }

  function collect(movieId, ttracks) {
    let map = tracksByMovie.get(movieId);
    if (!map) { map = new Map(); tracksByMovie.set(movieId, map); }
    for (const t of ttracks) {
      if (!t || t.isNoneTrack) continue;
      const id = String(t.new_track_id || t.id || (t.language + '|' + t.rawTrackType + '|' + !!t.isForcedNarrative));
      const urls = extractUrls(t);
      const prev = map.get(id);
      const track = {
        id,
        lang: t.language || t.bcp47 || '',
        label: t.languageDescription || t.language || '',
        kind: t.rawTrackType || t.trackType || 'subtitles',
        forced: !!t.isForcedNarrative,
        urls: Object.keys(urls).length ? urls : (prev ? prev.urls : {})
      };
      map.set(id, track);
    }
    post('tracks', { movieId, tracks: Array.from(map.values()) });
  }

  // --- 넷플릭스 플레이어 API ---
  function getPlayer() {
    try {
      const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
      const ids = vp.getAllPlayerSessionIds() || [];
      const id = ids.find((s) => /watch/i.test(s)) || ids[ids.length - 1];
      return id ? vp.getVideoPlayerBySessionId(id) : null;
    } catch (e) {
      return null;
    }
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== FROM_CS) return;
    switch (d.type) {
      case 'getTracks': {
        const map = tracksByMovie.get(String(d.movieId));
        post('tracks', { movieId: String(d.movieId), tracks: map ? Array.from(map.values()) : [] });
        break;
      }
      case 'seek': {
        const p = getPlayer();
        let ok = false;
        if (p && typeof p.seek === 'function') {
          try { p.seek(Math.max(0, Math.round(d.ms))); ok = true; } catch (e) { ok = false; }
        }
        if (!ok) {
          const v = document.querySelector('video');
          if (v) v.currentTime = Math.max(0, d.ms / 1000);
        }
        break;
      }
      case 'play':
      case 'pause': {
        const p = getPlayer();
        let ok = false;
        if (p && typeof p[d.type] === 'function') {
          try { p[d.type](); ok = true; } catch (e) { ok = false; }
        }
        if (!ok) {
          const v = document.querySelector('video');
          if (v) { if (d.type === 'play') v.play().catch(() => {}); else v.pause(); }
        }
        break;
      }
      case 'timeSync': {
        // 플레이어 기준 시간과 <video>.currentTime 사이의 차이를 알려줍니다.
        const p = getPlayer();
        const v = document.querySelector('video');
        if (p && v && typeof p.getCurrentTime === 'function') {
          try {
            const pt = p.getCurrentTime() / 1000;
            if (isFinite(pt)) post('timeSync', { offset: pt - v.currentTime });
          } catch (e) { /* 무시 */ }
        }
        break;
      }
    }
  });
})();
