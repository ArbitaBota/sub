/*
 * 넷플릭스를 흉내 낸 가짜 페이지에서 확장프로그램을 실제로 띄워 보는 테스트.
 * 사용법: node test/e2e.js <영상.webm 경로> [스크린샷 폴더]
 * (영상은 ffmpeg로 만들 수 있음: ffmpeg -f lavfi -i testsrc -f lavfi -i sine -t 40 video.webm)
 */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const { chromium } = require('playwright');

// NF_EXT로 다른 폴더(예: 압축을 푼 제출용 ZIP)를 검사할 수 있습니다
const EXT = process.env.NF_EXT ? path.resolve(process.env.NF_EXT) : path.resolve(__dirname, '..');
const VIDEO = process.argv[2];
const SHOTS = process.argv[3] || os.tmpdir();

const EN_VTT = `WEBVTT

1
00:00:01.000 --> 00:00:03.000
[door creaks]
Hello there, how are you?

2
00:00:04.000 --> 00:00:06.000
I'm fine, thank you.

3
00:00:07.000 --> 00:00:09.500
JOHN: Let's go to the station.

4
00:00:11.000 --> 00:00:13.000
It's getting late &amp; cold.
`;

const KO_DFXP = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
<body><div>
<p begin="10000000t" end="30000000t">안녕하세요,<br/>잘 지내세요?</p>
<p begin="40000000t" end="60000000t">잘 지내요, 고마워요.</p>
<p begin="70000000t" end="95000000t">역으로 가자.</p>
<p begin="110000000t" end="130000000t">늦고 추워지고 있어.</p>
</div></body></tt>`;

const JA_IMSC = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:tts="http://www.w3.org/ns/ttml#styling" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" ttp:tickRate="10000000">
<head><styling>
<style xml:id="rc" tts:ruby="container"/><style xml:id="rb" tts:ruby="base"/><style xml:id="rt" tts:ruby="text"/>
</styling></head>
<body><div>
<p begin="00:00:01.000" end="00:00:03.000">こんにちは、元気ですか？</p>
<p begin="00:00:04.000" end="00:00:06.000">（太郎）<span style="rc"><span style="rb">元気</span><span style="rt">げんき</span></span>です。ありがとう。</p>
<p begin="00:00:07.000" end="00:00:09.500">駅に行きましょう。</p>
<p begin="00:00:11.000" end="00:00:13.000">遅くて寒くなってきた。</p>
</div></body></tt>`;

const MANIFEST = {
  result: {
    movieId: 81234567,
    timedtexttracks: [
      { new_track_id: 'en1', language: 'en', languageDescription: 'English', rawTrackType: 'subtitles', isForcedNarrative: false, isNoneTrack: false,
        ttDownloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: 'https://ipv4-c001.oca.nflxvideo.net/en.vtt' }] } } },
      { new_track_id: 'en-forced', language: 'en', languageDescription: 'English (forced)', rawTrackType: 'subtitles', isForcedNarrative: true,
        ttDownloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: 'https://ipv4-c001.oca.nflxvideo.net/forced.vtt' }] } } },
      { new_track_id: 'ko1', language: 'ko', languageDescription: '한국어', rawTrackType: 'subtitles',
        ttDownloadables: { 'dfxp-ls-sdh': { downloadUrls: { a: 'https://ipv4-c002.oca.nflxvideo.net/ko.dfxp' } } } },
      { new_track_id: 'ja1', language: 'ja', languageDescription: '日本語', rawTrackType: 'subtitles',
        ttDownloadables: { 'imsc1.1': { urls: [{ url: 'https://ipv4-c003.oca.nflxvideo.net/ja.xml' }] } } },
      { new_track_id: 'th1', language: 'th', languageDescription: 'ไทย', rawTrackType: 'subtitles',
        ttDownloadables: { 'nflx-cmisc': { urls: [{ url: 'https://ipv4-c003.oca.nflxvideo.net/th.zip' }] } } },
      { new_track_id: 'none', isNoneTrack: true, language: 'none' }
    ]
  }
};

// 2026년 6월 이후 넷플릭스 형식: textTracks / downloadables, 주소창 번호와 다른 movieId, response.json()으로 읽음
// NF_FORMAT: new(기본) | old(2026년 6월 이전 형식) | noalias(작품 번호 연결 정보 없이 대체 연결)
const MODE = ['old', 'noalias'].includes(process.env.NF_FORMAT) ? process.env.NF_FORMAT : 'new';
const MANIFEST_NEW = JSON.parse(JSON.stringify(MANIFEST)
  .replace('"timedtexttracks"', '"textTracks"').replace(/"ttDownloadables"/g, '"downloadables"')
  .replace('"movieId":81234567', '"movieId":99887766'));
// 미리보기 등으로 먼저 받은 다른 작품의 목록 (섞이면 안 됨)
const MANIFEST_OTHER = { result: { movieId: 11111, textTracks: [{ new_track_id: 'x', language: 'en', rawTrackType: 'subtitles',
  downloadables: { 'webvtt-lssdh-ios8': { urls: [{ url: 'https://ipv4-c001.oca.nflxvideo.net/wrong.vtt' }] } } }] } };

const DELIVER = MODE === 'old'
  ? `window.__reqBody = JSON.parse(JSON.stringify({ url: '/licensedManifest', params: { profiles: ['playready-h264'], showAllSubDubTracks: false } }));
  setTimeout(() => { JSON.parse(${JSON.stringify(JSON.stringify(MANIFEST))}); }, 300);`
  : `JSON.parse(${JSON.stringify(JSON.stringify(MANIFEST_OTHER))});
  window.__reqBody = JSON.parse(JSON.stringify({ url: '/licensedManifest', params: { profiles: ['playready-h264'], showAllSubDubTracks: false } }));
  ${MODE === 'noalias' ? '' : 'JSON.stringify({ movieId: 99887766, params: { sessionParams: { uiplaycontext: { video_id: 81234567 } } } });'}
  setTimeout(() => { fetch('/manifest.json').then((r) => r.json()); }, 300);`;

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Netflix</title>
<style>body{margin:0;background:#000;overflow:hidden}.watch-video{position:relative;width:100vw;height:100vh}
video{width:100%;height:100%}.player-timedtext{position:absolute;bottom:20px;width:100%;text-align:center;color:#fff;font-size:30px}</style>
</head><body><div class="watch-video">
<video id="v" src="/video.webm" muted playsinline></video>
<div class="player-timedtext">NATIVE SUBTITLE</div>
<div data-uia="video-title"><h4>테스트 시리즈</h4><span>1화</span></div>
</div>
<script>
  const v = document.getElementById('v');
  window.__seeks = [];
  window.netflix = { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: {
    getAllPlayerSessionIds: () => ['watch-1'],
    getVideoPlayerBySessionId: () => ({
      seek: (ms) => { window.__seeks.push(ms); v.currentTime = ms / 1000; },
      play: () => v.play(), pause: () => v.pause(),
      getCurrentTime: () => v.currentTime * 1000
    })
  } }) } } } };
  ${DELIVER}
</script></body></html>`;

// 영상 시간 이동이 되도록 Range 요청을 지원합니다
function serveRange(route, buf, type) {
  const range = route.request().headers()['range'];
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (!m) return route.fulfill({ body: buf, contentType: type, headers: { 'Accept-Ranges': 'bytes' } });
  const start = m[1] ? parseInt(m[1], 10) : 0;
  const end = m[2] ? Math.min(parseInt(m[2], 10), buf.length - 1) : buf.length - 1;
  return route.fulfill({
    status: 206,
    body: buf.subarray(start, end + 1),
    headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${buf.length}`, 'Content-Length': String(end - start + 1) }
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error('실패: ' + msg);
  console.log('  ✓ ' + msg);
}

(async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nfxd-'));
  const ctx = await chromium.launchPersistentContext(userDir, {
    headless: false,
    args: ['--headless=new', `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--autoplay-policy=no-user-gesture-required'],
    viewport: { width: 1280, height: 800 } // 스토어 스크린샷 크기
  });
  const errors = [];
  await ctx.route('https://www.netflix.com/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === '/manifest.json') return route.fulfill({ body: JSON.stringify(MANIFEST_NEW), contentType: 'application/json' });
    if (u.pathname === '/video.webm') return serveRange(route, fs.readFileSync(VIDEO), 'video/webm');
    return route.fulfill({ body: PAGE, contentType: 'text/html; charset=utf-8' });
  });
  const subRequests = [];
  await ctx.route('https://*.nflxvideo.net/**', (route) => {
    const p = new URL(route.request().url()).pathname;
    subRequests.push(p);
    const body = { '/en.vtt': EN_VTT, '/ko.dfxp': KO_DFXP, '/ja.xml': JA_IMSC }[p];
    return body ? route.fulfill({ body, contentType: 'text/plain' }) : route.fulfill({ status: 404, body: '' });
  });
  await ctx.route('https://translate.googleapis.com/**', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([[['[번역]' + q, q]], q.split(' ').length === 1 ? [['명사', ['역', '정거장']]] : null]) });
  });
  await ctx.route('https://api.dictionaryapi.dev/**', (route) => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify([{ word: 'station', phonetic: '/ˈsteɪʃən/', phonetics: [], meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'A place where trains stop.', example: 'the train station' }] }] }]) }));
  await ctx.route('https://jisho.org/**', (route) => route.fulfill({ contentType: 'application/json',
    body: JSON.stringify({ data: [{ japanese: [{ word: '駅', reading: 'えき' }], jlpt: ['jlpt-n5'], senses: [{ parts_of_speech: ['Noun'], english_definitions: ['station'] }] }] }) }));

  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');

  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('https://www.netflix.com/watch/81234567');
  const shot = async (n) => {
    await page.evaluate(() => { const t = document.querySelector('.nfxd-toast'); if (t) t.classList.remove('nfxd-show'); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, n + '.png') });
  };

  console.log('형식: ' + MODE);
  console.log('1단계: 이중 자막');
  const req = await page.evaluate(() => window.__reqBody);
  assert(req.params.profiles.includes('webvtt-lssdh-ios8') && req.params.showAllSubDubTracks === true, '요청에 텍스트 자막 형식과 전체 언어 요청 추가');
  await page.waitForFunction(() => document.querySelector('.nfxd-host'));
  // 멈춘 상태로 첫 문장 위치에 둡니다 (noalias에서는 대체 연결까지 3초 정도 걸림)
  await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1.5; });
  await page.waitForFunction(() => /Hello there/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 10000 });
  const l0 = await page.textContent('.nfxd-line-0');
  const l1 = await page.textContent('.nfxd-line-1');
  assert(!l0.includes('door creaks'), '효과음 설명 제거: ' + l0);
  assert(l1.includes('안녕하세요') && l1.includes('잘 지내세요'), '한국어 줄 표시: ' + l1.replace(/\s+/g, ' '));
  const nativeHidden = await page.evaluate(() => getComputedStyle(document.querySelector('.player-timedtext')).display === 'none');
  assert(nativeHidden, '넷플릭스 기본 자막 숨김');
  assert(!subRequests.includes('/wrong.vtt'), '미리보기로 받은 다른 작품의 자막은 받지 않음');
  await page.mouse.move(600, 300);
  await shot('1-dual');

  console.log('문장 이동');
  await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 2; });
  await page.waitForTimeout(200);
  await page.keyboard.press('KeyD');
  await page.waitForFunction(() => /fine, thank/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 4000 });
  let seeks = await page.evaluate(() => window.__seeks);
  assert(seeks.length && Math.abs(seeks[seeks.length - 1] - 4010) < 5, '다음 문장(D) → 넷플릭스 플레이어 API로 4.01초 이동');
  await page.keyboard.press('KeyD');
  await page.waitForFunction(() => /station/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 4000 });
  const l0b = await page.textContent('.nfxd-line-0');
  assert(!/JOHN/.test(l0b), '화자 이름 제거: ' + l0b);
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => /fine, thank/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 4000 });
  assert(true, '이전 문장(A)');

  console.log('자동 정지');
  await page.keyboard.press('KeyQ');
  await page.waitForFunction(() => document.querySelector('video').paused, null, { timeout: 5000 });
  const tPause = await page.evaluate(() => document.querySelector('video').currentTime);
  assert(tPause > 5.8 && tPause < 6.4, '문장 끝(6.0초)에서 자동 정지: ' + tPause.toFixed(2));
  const held = await page.textContent('.nfxd-line-0');
  assert(/fine, thank/.test(held), '멈춘 동안 문장 계속 표시');
  await page.keyboard.press('KeyS');
  await page.waitForFunction(() => !document.querySelector('video').paused, null, { timeout: 3000 });
  await page.waitForFunction(() => document.querySelector('video').paused, null, { timeout: 5000 });
  const tPause2 = await page.evaluate(() => document.querySelector('video').currentTime);
  assert(tPause2 > 5.8 && tPause2 < 6.4, '다시 듣기(S) 후 같은 문장 끝에서 다시 정지');
  await page.keyboard.press('KeyQ');

  console.log('문장 반복');
  await sw.evaluate(() => chrome.storage.sync.set({ loopCount: 2 }));
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyS');
  await page.waitForTimeout(300);
  const seekCount = (await page.evaluate(() => window.__seeks)).length;
  await page.waitForFunction((n) => window.__seeks.length > n, seekCount, { timeout: 5000 });
  seeks = await page.evaluate(() => window.__seeks);
  assert(Math.abs(seeks[seeks.length - 1] - 4010) < 5, '문장 끝에서 시작으로 되돌아감 (반복)');
  const loopLabel = await page.textContent('.nfxd-tb-loop');
  assert(/2\/2/.test(loopLabel), '반복 횟수 표시: ' + loopLabel);
  await page.waitForFunction(() => document.querySelector('video').currentTime > 7.2, null, { timeout: 6000 });
  assert(true, '정해진 횟수(2번) 후 다음 문장으로 진행');
  await page.keyboard.press('KeyR');

  console.log('2단계: 속도, 가리기, 대본');
  await page.keyboard.press('KeyZ');
  await page.keyboard.press('KeyZ');
  const rate = await page.evaluate(() => document.querySelector('video').playbackRate);
  assert(Math.abs(rate - 0.8) < 0.01, '재생 속도 0.8x');
  await page.keyboard.press('KeyB');
  await page.waitForFunction(() => document.querySelector('.nfxd-line-1').classList.contains('nfxd-blur'));
  assert(true, '번역 줄 가리기');
  await page.keyboard.press('KeyT');
  const items = await page.$$eval('.nfxd-side-item', (els) => els.length);
  assert(items === 4, '대본 사이드바에 4문장');
  await page.click('.nfxd-side-item[data-idx="3"] .nfxd-side-time');
  await page.waitForFunction(() => /late/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 4000 });
  assert(true, '대본에서 문장 클릭 → 이동');
  await page.mouse.move(640, 200);
  await shot('2-sidebar');

  console.log('3단계: 사전, 저장');
  await page.evaluate(() => document.querySelector('video').pause());
  await page.click('.nfxd-line-0 .nfxd-w >> nth=0');
  await page.waitForFunction(() => document.querySelector('.nfxd-dict.nfxd-open') && /번역|명사/.test(document.querySelector('.nfxd-dict').textContent), null, { timeout: 5000 });
  assert(true, '단어 클릭 → 사전 창 (번역 표시)');
  await page.click('.nfxd-dict .nfxd-btn-primary');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(400);
  const saved = await sw.evaluate(() => new Promise((r) => chrome.storage.local.get('nfxd_items', (x) => r(x.nfxd_items || []))));
  assert(saved.some((x) => x.type === 'word') && saved.some((x) => x.type === 'sentence'), '단어와 문장 저장됨 (' + saved.length + '개)');
  assert(saved.find((x) => x.type === 'sentence').translation.includes('추워'), '문장 저장 시 번역 함께 저장');
  assert(saved[0].title === '테스트 시리즈 · 1화', '작품 제목 저장: ' + saved[0].title);
  await page.keyboard.press('KeyT');
  await page.keyboard.press('KeyB'); await page.keyboard.press('KeyB'); await page.keyboard.press('KeyB');

  console.log('일본어 + 후리가나');
  await sw.evaluate(() => chrome.storage.sync.set({ lang1: 'ja', lang2: 'ko', lang3: 'en' }));
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 7.5; });
  await page.waitForFunction(() => document.querySelector('.nfxd-line-0 ruby'), null, { timeout: 20000 });
  const rubyText = await page.$$eval('.nfxd-line-0 ruby', (r) => r.map((x) => x.textContent).join(' '));
  assert(/駅えき/.test(rubyText) && /行い/.test(rubyText), '후리가나: ' + rubyText);
  await page.waitForFunction(() => /station/.test(document.querySelector('.nfxd-line-2').textContent), null, { timeout: 5000 });
  const l2 = await page.textContent('.nfxd-line-2');
  assert(/station/.test(l2), '3번 줄 영어: ' + l2);
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 4.5; });
  await page.waitForFunction(() => /元気/.test(document.querySelector('.nfxd-line-0').textContent));
  const jaLine = await page.evaluate(() => { const c = document.querySelector('.nfxd-line-0').cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent; });
  assert(jaLine === '元気です。ありがとう。', '원본 루비/화자 제거: ' + jaLine);
  await page.click('.nfxd-line-0 .nfxd-w >> nth=0');
  await page.waitForFunction(() => /えき|station/.test(document.querySelector('.nfxd-dict').textContent), null, { timeout: 5000 });
  assert(true, '일본어 사전 (jisho)');
  await page.mouse.move(640, 300);
  await shot('3-japanese');
  await page.keyboard.press('Escape');

  console.log('없는 언어 / 이미지 자막 / 기계 번역');
  await sw.evaluate(() => chrome.storage.sync.set({ lang1: 'en', lang2: 'fr', lang3: 'th' }));
  await page.evaluate(() => { const v = document.querySelector('video'); v.pause(); v.currentTime = 1.5; });
  await page.waitForFunction(() => /Hello there/.test(document.querySelector('.nfxd-line-0').textContent), null, { timeout: 5000 });
  await page.waitForTimeout(800);
  assert((await page.textContent('.nfxd-line-1')).trim() === '', '기계 번역은 기본 꺼짐 (번역 줄 비어 있음)');
  await sw.evaluate(() => chrome.storage.sync.set({ machineTranslate: true }));
  await page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 1.5; });
  await page.waitForFunction(() => /\[번역\]/.test(document.querySelector('.nfxd-line-1').textContent), null, { timeout: 5000 });
  assert(await page.evaluate(() => document.querySelector('.nfxd-line-1').classList.contains('nfxd-mt')), '없는 언어(프랑스어) → 기계 번역 표시');
  const badge = await page.textContent('.nfxd-tb-status');
  assert(/이미지 자막/.test(badge) && /없음/.test(badge), '상태 표시: ' + badge);

  console.log('옵션 페이지');
  const extId = sw.url().split('/')[2];
  const opt = await ctx.newPage();
  opt.on('pageerror', (e) => errors.push('options: ' + e.message));
  await opt.goto(`chrome-extension://${extId}/src/options/options.html`);
  await opt.waitForSelector('#itemsBody tr');
  const rows = await opt.$$eval('#itemsBody tr', (r) => r.length);
  assert(rows === saved.length, '단어장 목록 ' + rows + '개');
  await opt.screenshot({ path: path.join(SHOTS, '4-options.png') });
  const pop = await ctx.newPage();
  pop.on('pageerror', (e) => errors.push('popup: ' + e.message));
  await pop.setViewportSize({ width: 360, height: 760 });
  await pop.goto(`chrome-extension://${extId}/src/popup/popup.html`);
  await pop.waitForSelector('.nfxd-row');
  await pop.screenshot({ path: path.join(SHOTS, '5-popup.png') });

  const realErrors = errors.filter((e) => !/favicon|Failed to load resource/.test(e));
  assert(realErrors.length === 0, '페이지 오류 없음' + (realErrors.length ? ': ' + realErrors.join(' | ') : ''));
  console.log('\n모든 테스트 통과');
  await ctx.close();
})().catch(async (e) => {
  console.error(e);
  process.exit(1);
});
