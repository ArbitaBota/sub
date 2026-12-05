/* 자막 파서: WebVTT, TTML(DFXP / IMSC1.1) → [{start, end, text}] (초 단위) */
(function (root) {
  'use strict';

  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };

  function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isFinite(code) ? String.fromCodePoint(code) : m;
      }
      const k = e.toLowerCase();
      return k in ENTITIES ? ENTITIES[k] : m;
    });
  }

  function cleanText(s) {
    return s.replace(/[‎‏‪-‮]/g, '')
      .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
  }

  // --- WebVTT ---
  function parseVttTime(s) {
    const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/);
    if (!m) return NaN;
    return (parseInt(m[1] || '0', 10) * 3600) + parseInt(m[2], 10) * 60 + parseInt(m[3], 10) + parseInt(m[4].padEnd(3, '0'), 10) / 1000;
  }

  function parseVtt(text) {
    const cues = [];
    const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/);
    for (const block of blocks) {
      const lines = block.split('\n');
      const ti = lines.findIndex((l) => l.includes('-->'));
      if (ti < 0) continue;
      const [a, b] = lines[ti].split('-->');
      const start = parseVttTime(a);
      const end = parseVttTime(b);
      if (!isFinite(start) || !isFinite(end)) continue;
      let body = lines.slice(ti + 1).join('\n');
      // <ruby>base<rt>reading</rt></ruby> → base
      body = body.replace(/<rt>[\s\S]*?<\/rt>/gi, '').replace(/<rp>[\s\S]*?<\/rp>/gi, '');
      body = body.replace(/<[^>]+>/g, '');
      body = cleanText(decodeEntities(body));
      if (body) cues.push({ start, end, text: body });
    }
    return mergeCues(cues);
  }

  // --- TTML ---
  function attr(el, local) {
    if (!el || !el.attributes) return null;
    for (const a of el.attributes) {
      const name = a.localName || a.name.split(':').pop();
      if (name === local) return a.value;
    }
    return null;
  }

  function makeTimeParser(tt) {
    const tickRate = parseFloat(attr(tt, 'tickRate')) || 10000000;
    const frameRate = parseFloat(attr(tt, 'frameRate')) || 30;
    const mult = (attr(tt, 'frameRateMultiplier') || '1 1').split(/\s+/).map(Number);
    const fps = frameRate * ((mult[0] || 1) / (mult[1] || 1));
    return function (s) {
      if (!s) return NaN;
      s = s.trim();
      let m;
      if ((m = s.match(/^([\d.]+)t$/))) return parseFloat(m[1]) / tickRate;
      if ((m = s.match(/^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/))) return +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
      if ((m = s.match(/^(\d+):(\d{2}):(\d{2}):(\d+(?:\.\d+)?)$/))) return +m[1] * 3600 + +m[2] * 60 + +m[3] + parseFloat(m[4]) / fps;
      if ((m = s.match(/^([\d.]+)(h|m|s|ms|f)$/))) {
        const v = parseFloat(m[1]);
        return { h: v * 3600, m: v * 60, s: v, ms: v / 1000, f: v / fps }[m[2]];
      }
      return NaN;
    };
  }

  function parseTtml(text) {
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const tt = doc.documentElement;
    if (!tt || tt.getElementsByTagName('parsererror').length) return [];
    const toSec = makeTimeParser(tt);

    // 스타일 ID → ruby 속성
    const rubyStyle = {};
    for (const st of tt.getElementsByTagNameNS('*', 'style')) {
      const id = attr(st, 'id');
      const ruby = attr(st, 'ruby');
      if (id && ruby) rubyStyle[id] = ruby;
    }
    function rubyOf(el) {
      const own = attr(el, 'ruby');
      if (own) return own;
      const refs = (attr(el, 'style') || '').split(/\s+/);
      for (const r of refs) if (rubyStyle[r]) return rubyStyle[r];
      return null;
    }

    function textOf(node) {
      let out = '';
      for (const c of node.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue.replace(/[\r\n\t]+/g, ' ');
        else if (c.nodeType === 1) {
          const name = c.localName;
          if (name === 'br') out += '\n';
          else {
            const r = rubyOf(c);
            if (r === 'text' || r === 'textContainer') continue; // 원본 후리가나는 제외
            out += textOf(c);
          }
        }
      }
      return out;
    }

    const cues = [];
    for (const p of tt.getElementsByTagNameNS('*', 'p')) {
      const start = toSec(attr(p, 'begin'));
      let end = toSec(attr(p, 'end'));
      if (!isFinite(end)) {
        const dur = toSec(attr(p, 'dur'));
        if (isFinite(dur)) end = start + dur;
      }
      if (!isFinite(start) || !isFinite(end)) continue;
      // 원본의 줄바꿈 문자는 공백으로, <br>만 줄바꿈으로 처리합니다 (textOf)
      const body = cleanText(textOf(p));
      if (body) cues.push({ start, end, text: body });
    }
    return mergeCues(cues);
  }

  // 같은 시간대에 나뉜 자막(위/아래 위치 등)을 하나로 합칩니다.
  function mergeCues(cues) {
    cues.sort((a, b) => a.start - b.start || a.end - b.end);
    const out = [];
    for (const c of cues) {
      const last = out[out.length - 1];
      if (last && Math.abs(last.start - c.start) < 0.01 && Math.abs(last.end - c.end) < 0.01) {
        if (!last.text.split('\n').includes(c.text)) last.text += '\n' + c.text;
      } else {
        out.push({ start: c.start, end: c.end, text: c.text });
      }
    }
    return out;
  }

  // 효과음/화자 표시 제거
  function removeSdh(cues) {
    const out = [];
    for (const c of cues) {
      const lines = c.text.split('\n').map((l) => l
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\([^)]*\)/g, '')
        .replace(/（[^）]*）/g, '')
        .replace(/〔[^〕]*〕/g, '')
        .replace(/^\s*[-‐–]?\s*[A-Z][A-Z0-9 .'’\-]{1,30}:\s*/, (m) => (/^\s*[-‐–]/.test(m) ? '- ' : ''))
        .replace(/\s+/g, ' ')
        .trim()
      ).filter((l) => l && !/^[-‐–♪~\s]*$/.test(l));
      if (lines.length) out.push({ start: c.start, end: c.end, text: lines.join('\n') });
    }
    return out;
  }

  function parseSubtitle(text, format) {
    const t = text.trimStart();
    if (format && /vtt/i.test(format)) return parseVtt(text);
    if (t.startsWith('WEBVTT')) return parseVtt(text);
    if (t.startsWith('<')) return parseTtml(text);
    return parseVtt(text);
  }

  root.NFXDParsers = { parseVtt, parseTtml, parseSubtitle, removeSdh, mergeCues, decodeEntities };
})(typeof self !== 'undefined' ? self : this);
