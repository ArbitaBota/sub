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
  const aliases = new Map(); // 넷플릭스 내부 movieId -> 주소창 /watch/ID (서로 다를 수 있음)
  let manifestCount = 0;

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
      // 주소창의 작품 번호(video_id)와 실제 재생 번호(movieId)가 다를 때를 기록
      if (value && typeof value === 'object' && (typeof value.movieId === 'number' || typeof value.movieId === 'string')) {
        const ctx = value.params && value.params.sessionParams && value.params.sessionParams.uiplaycontext;
        const videoId = ctx && ctx.video_id;
        if (videoId != null && String(videoId) !== String(value.movieId)) {
          aliases.set(String(value.movieId), String(videoId));
          const map = tracksByMovie.get(String(value.movieId));
          if (map) post('tracks', { movieId: String(videoId), tracks: Array.from(map.values()) });
        }
      }
    } catch (e) { /* 무시 */ }
    return origStringify.apply(this, arguments);
  };

  // --- 응답 가로채기: 자막 트랙 목록 수집 ---
  // 넷플릭스는 2026년 6월쯤 키 이름을 timedtexttracks → textTracks, ttDownloadables → downloadables로 바꿨습니다.
  function inspect(value) {
    try {
      if (value && typeof value === 'object') {
        const r = value.result && typeof value.result === 'object' ? value.result : value;
        const list = r && (Array.isArray(r.timedtexttracks) ? r.timedtexttracks : Array.isArray(r.textTracks) ? r.textTracks : null);
        const id = r && (r.movieId != null ? r.movieId : r.videoId);
        if (list && id != null) collect(String(id), list);
      }
    } catch (e) { /* 무시 */ }
  }

  const origParse = JSON.parse;
  JSON.parse = function () {
    const value = origParse.apply(this, arguments);
    inspect(value);
    return value;
  };

  // fetch 응답을 response.json()으로 읽는 경우 (JSON.parse를 거치지 않음)
  try {
    const origJson = Response.prototype.json;
    Response.prototype.json = function () {
      return origJson.apply(this, arguments).then((v) => { inspect(v); return v; });
    };
  } catch (e) { /* 무시 */ }

  function extractUrls(track) {
    const out = {};
    const dl = track.ttDownloadables || track.downloadables || {};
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
      const lang = t.language || t.bcp47 || t.languageCode || t.locale || '';
      const kind = t.rawTrackType || t.trackType || 'subtitles';
      const id = String(t.new_track_id || t.trackId || t.id || (lang + '|' + kind + '|' + !!t.isForcedNarrative + '|' + (t.trackVariant || '')));
      const urls = extractUrls(t);
      const prev = map.get(id);
      const track = {
        id,
        lang,
        label: t.languageDescription || t.displayName || lang,
        kind,
        forced: !!t.isForcedNarrative,
        urls: Object.keys(urls).length ? urls : (prev ? prev.urls : {})
      };
      map.set(id, track);
    }
    manifestCount++;
    const tracks = Array.from(map.values());
    post('tracks', { movieId, tracks, manifestCount });
    const alias = aliases.get(movieId);
    if (alias) post('tracks', { movieId: alias, tracks, manifestCount });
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
        // 이미 받은 목록을 모두 다시 보냅니다 (콘텐츠 스크립트가 늦게 시작했을 때)
        for (const [mid, map] of tracksByMovie) {
          const tracks = Array.from(map.values());
          post('tracks', { movieId: mid, tracks, manifestCount });
          const alias = aliases.get(mid);
          if (alias) post('tracks', { movieId: alias, tracks, manifestCount });
        }
        post('hello', { manifestCount });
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
